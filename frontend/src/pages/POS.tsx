import { useState, useEffect, useMemo, useRef } from 'react';
import { useLocation } from 'react-router-dom';
import { useCartStore, useProductStore, type CartItem } from '../store/cartStore';
import { useSaleStore, useExpenseStore, getLocalDateString } from '../store/dataStore';
import { useSyncQueueStore } from '../store/syncQueueStore';
import { useStationeryStore, type StationeryService } from '../store/stationeryStore';
import { useSettingsStore } from '../store/settingsStore';
import { useAuthStore } from '../store/authStore';
import { hasFeature } from '../lib/entitlements';
import { Search, Plus, Minus, Trash2, AlertCircle, Clock, Save, X, ScanLine, Printer, PiggyBank, Layers, ArrowRightLeft } from 'lucide-react';
import ReceiptPreviewModal from '../components/ReceiptPreviewModal';
import BarcodeScanner from '../components/BarcodeScanner';
import { generateInvoiceNumber } from '../utils/invoiceNumber';
import { toast } from 'sonner';
import { dispatchSalePushNotification } from '../utils/pushNotifications';
import { beginTransactionWork, endTransactionWork } from '../utils/appSessionGuard';
import { calcDailyRealizedProfit, getRemittanceAppreciation } from '../utils/profitUtils';
import {
  validateCartStock,
  getInCartDemandForProduct,
  getRemainingStockForProduct,
  getMaxAllowedQuantityForCartItem,
  canIncrementCartItem,
} from '../utils/stockValidation';
import {
  getMinWholesaleQty,
  getProductPriceForMode,
  isProductWholesaleAvailable,
  previewModeSwitch,
  validateCartForSellingMode,
  type ModeSwitchPreview,
  type SellingMode,
} from '../utils/wholesaleUtils';

export default function POS() {
  const location = useLocation();
  const queryParams = new URLSearchParams(location.search);
  
  const [searchTerm, setSearchTerm] = useState(queryParams.get('search') || '');
  const [catFilter, setCatFilter] = useState(queryParams.get('category') || 'All');
  
  const [paymentMethod, setPaymentMethod] = useState('CASH');
  const [customerName, setCustomerName] = useState('');
  const [customerPhone, setCustomerPhone] = useState('0');
  const [customerId, setCustomerId] = useState('');
  const [dueDate, setDueDate] = useState('');
  const [creditInitialPayment, setCreditInitialPayment] = useState<number | ''>('');
  const [amountPaid, setAmountPaid] = useState<number | ''>('');
  const [errorMsg, setErrorMsg] = useState('');
  const [showHeldCarts, setShowHeldCarts] = useState(false);
  const [showScanner, setShowScanner] = useState(false);

  const [receiptData, setReceiptData] = useState<null | {
    items: CartItem[]; subtotal: number; discount: number; taxAmount: number;
    taxName: string; taxType: string; total: number; paymentMethod: string;
    amountPaid: number; customerName?: string; customerPhone?: string; customerId?: string; invoiceNumber: string; dueDate?: string; createdAt?: number; sellingMode?: SellingMode;
  }>(null);
  const [txStatus, setTxStatus] = useState<{ type: 'success' | 'error', message: string } | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [modeSwitchPreview, setModeSwitchPreview] = useState<ModeSwitchPreview | null>(null);

  const searchInputRef = useRef<HTMLInputElement>(null);
  const cartSectionRef = useRef<HTMLDivElement>(null);
  const cartActionsRef = useRef<HTMLDivElement>(null);
  const prevCartLengthRef = useRef(0);

  const cart = useCartStore();
  const { products, isLoading: productsLoading, loadProducts } = useProductStore();
  const { sales, addSale } = useSaleStore();
  const { expenses } = useExpenseStore();
  const { services: stationeryServices, loadStationeryServices } = useStationeryStore();
  const settings = useSettingsStore();
  const wholesaleEnabled = settings.wholesaleEnabled === true;
  const sellingMode: SellingMode = wholesaleEnabled ? cart.sellingMode : 'RETAIL';
  const servicesEnabled = settings.servicesEnabled !== false && sellingMode === 'RETAIL';
  const stationeryEnabled = servicesEnabled && settings.stationeryServicesEnabled !== false && hasFeature('stationeryEnabled');
  const { user } = useAuthStore();
  const { taxRate, taxName, taxType } = settings;

  // Manual savings target modal — cashier can check today's remittance amount on demand
  const [showTargetModal, setShowTargetModal] = useState(false);
  const today = getLocalDateString();
  const posFinancials = useMemo(() => calcDailyRealizedProfit(
    today,
    sales,
    expenses,
    settings.dailySavingsPercentage ?? 10,
    settings.dailySavingsEnabled ?? true,
  ), [today, sales, expenses, settings.dailySavingsPercentage, settings.dailySavingsEnabled]);

  const normalizeCategory = (cat: string) => {
    if (!cat) return 'General';
    const lower = cat.trim().toLowerCase();
    if (lower === 'stationery service') return 'Stationery Services';
    if (lower === 'stationery' || lower === 'stationery items') return 'Stationery Items';
    if (lower === 'accessories' || lower === 'accessory') return 'Accessories';
    if (lower === 'electronics & accessories' || lower === 'electronics and accessories') return 'Electronics & Accessories';
    if (lower === 'services' || lower === 'service') return 'Services';
    if (lower === 'general') return 'General';
    return cat.trim();
  };

  const visibleProducts = products.filter(p => !p.isEquipment && (servicesEnabled || !p.isService));
  const productCategories = Array.from(new Set(visibleProducts.map(p => normalizeCategory(p.category)).filter(Boolean)))
    .filter(c => servicesEnabled || (c !== 'Services' && c !== 'Stationery Services'));
  const canonicalOrder = stationeryEnabled
    ? ['All', 'Accessories', 'Electronics & Accessories', 'Services', 'Stationery Items', 'General']
    : servicesEnabled
      ? ['All', 'Accessories', 'Electronics & Accessories', 'Services', 'General']
      : ['All', 'Accessories', 'Electronics & Accessories', 'Stationery Items', 'General'];
  const categories = [
    'All',
    ...canonicalOrder.filter(c => c !== 'All' && productCategories.includes(c)),
    ...productCategories.filter(c => !canonicalOrder.includes(c))
  ];

  const filteredProducts = visibleProducts.filter(p => {
    const pCat = normalizeCategory(p.category) || 'General';
    const q = searchTerm.toLowerCase();
    const matchSearch = (p.name || '').toLowerCase().includes(q) ||
      (p.sku || '').toLowerCase().includes(q);
    const matchCat = catFilter === 'All' || pCat === catFilter;
    return matchSearch && matchCat;
  });

  // Stationery services filtered by search (only when module is enabled)
  const filteredStationeryServices = stationeryEnabled
    ? stationeryServices.filter(s =>
        catFilter === 'All' || catFilter === 'Stationery Services'
          ? s.serviceName.toLowerCase().includes(searchTerm.toLowerCase())
          : false
      )
    : [];

  const handleAddStationeryToCart = (svc: StationeryService) => {
    const matCost = svc.materialsUsed.reduce((sum, m) => {
      const product = products.find(p => p.id === m.inventoryItemId);
      return sum + (product?.costPrice || 0) * m.quantityPerUnit;
    }, 0);
    const unitCost = matCost + (svc.laborCost || 0) + (svc.electricityCost || 0) + (svc.otherOverheadCost || 0);

    const res = cart.addItem({
      id: `stationery_${svc.id}`,
      name: svc.serviceName,
      sku: 'STAT-SVC',
      unitPrice: svc.sellingPrice,
      costPrice: unitCost,
      quantity: 1,
      discount: 0,
      isService: true,
      materialsConsumed: svc.materialsUsed.map(m => {
        const product = products.find(p => p.id === m.inventoryItemId);
        return {
          inventoryItemId: m.inventoryItemId,
          quantityPerUnit: m.quantityPerUnit,
          name: product?.name || m.inventoryItemId
        };
      })
    });

    if (!res.ok) {
      playSound('error');
      toast.error(`Cannot add "${svc.serviceName}"`, { description: res.error || 'Insufficient material stock.' });
      return;
    }

    playSound('success');
    toast.success(`Added ${svc.serviceName} to cart`);
    setSearchTerm('');
  };

  const finalTotal = useMemo(() => {
    const baseTotal = cart.getTotal();
    if (taxRate > 0 && taxType === 'EXCLUSIVE') {
      return baseTotal + (baseTotal * (taxRate / 100));
    }
    return baseTotal;
  }, [cart.getTotal(), taxRate, taxType]);

  const productMap = useMemo(
    () => new Map(products.map((p) => [p.id, p])),
    [products],
  );

  const cartStockCheck = useMemo(
    () => validateCartStock(cart.items, products),
    [cart.items, products],
  );

  const cartModeCheck = useMemo(
    () => validateCartForSellingMode(cart.items, products, sellingMode, wholesaleEnabled),
    [cart.items, products, sellingMode, wholesaleEnabled],
  );
  // Keep checkout validation intact while avoiding repetitive minimum-quantity warnings in the cart.
  const visibleCartModeIssues = cartModeCheck.issues.filter(
    (issue) => issue.reason !== 'BELOW_MIN_WHOLESALE_QTY',
  );
  const visibleCartModeError = visibleCartModeIssues.map((issue) => issue.message).join(' ');

  // Enforce Retail mode automatically if Wholesale is disabled in settings
  useEffect(() => {
    if (!wholesaleEnabled && cart.sellingMode === 'WHOLESALE') {
      if (cart.items.length === 0) {
        cart.setSellingMode('RETAIL');
      } else {
        const preview = previewModeSwitch(cart.items, products, 'RETAIL', cart.globalDiscount);
        cart.replaceCartForMode(preview.eligibleItems, 'RETAIL');
        toast.warning('Wholesale mode was disabled in Business Settings', {
          description: 'Cart has been switched to Retail mode and prices recalculated.',
        });
      }
    }
  }, [wholesaleEnabled, cart.sellingMode, cart.items.length, products]);

  // Load stationery services (when enabled) and products when POS mounts
  useEffect(() => {
    loadProducts();
    if (stationeryEnabled) {
      loadStationeryServices();
    } else if (catFilter === 'Stationery Services') {
      setCatFilter('All');
    }
    if (!servicesEnabled && catFilter === 'Services') {
      setCatFilter('All');
    }
  }, [stationeryEnabled, servicesEnabled]);

  useEffect(() => {
    if (paymentMethod === 'CASH') {
      setAmountPaid(finalTotal || '');
    } else {
      // Clear stale cash amount when switching to CREDIT or other methods
      setAmountPaid('');
    }
  }, [paymentMethod, finalTotal]);

  // Auto-scroll to action buttons whenever a new item is added on mobile
  useEffect(() => {
    if (cart.items.length > prevCartLengthRef.current && window.innerWidth < 1024) {
      setTimeout(() => {
        cartActionsRef.current?.scrollIntoView({ behavior: 'smooth', block: 'end' });
      }, 50);
    }
    prevCartLengthRef.current = cart.items.length;
  }, [cart.items.length]);

const playSound = (type: 'success' | 'error') => {
  try {
    const AudioContext = window.AudioContext || (window as any).webkitAudioContext;
    if (!AudioContext) return;
    const ctx = new AudioContext();
    const osc = ctx.createOscillator();
    const gain = ctx.createGain();
    
    osc.connect(gain);
    gain.connect(ctx.destination);
    
    if (type === 'success') {
      osc.type = 'sine';
      osc.frequency.setValueAtTime(800, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(1200, ctx.currentTime + 0.1);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.1);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.1);
    } else {
      osc.type = 'square';
      osc.frequency.setValueAtTime(300, ctx.currentTime);
      osc.frequency.exponentialRampToValueAtTime(200, ctx.currentTime + 0.2);
      gain.gain.setValueAtTime(0.1, ctx.currentTime);
      gain.gain.exponentialRampToValueAtTime(0.01, ctx.currentTime + 0.2);
      osc.start(ctx.currentTime);
      osc.stop(ctx.currentTime + 0.2);
    }
  } catch (e) {
    console.error('Audio playback failed', e);
  }
};

  const handlePayNow = async () => {
    setErrorMsg('');
    if (isSubmitting) return;
    if (cart.items.length === 0) {
      toast.error('Cart is empty');
      return;
    }

    const stockCheck = validateCartStock(cart.items, products);
    if (!stockCheck.ok) {
      playSound('error');
      setTxStatus({ type: 'error', message: stockCheck.error || 'Insufficient stock for one or more items.' });
      toast.error('Stock limit exceeded', { description: stockCheck.error });
      return;
    }

    const modeCheck = validateCartForSellingMode(cart.items, products, sellingMode, wholesaleEnabled);
    if (!modeCheck.ok) {
      playSound('error');
      setTxStatus({ type: 'error', message: modeCheck.error || 'One or more cart items do not qualify for the active selling mode.' });
      toast.error(`${sellingMode === 'WHOLESALE' ? 'Wholesale' : 'Retail'} validation failed`, { description: modeCheck.error });
      return;
    }

    if (paymentMethod === 'CREDIT') {
      if (!customerName.trim() || !customerPhone.trim()) {
        playSound('error');
        setTxStatus({ type: 'error', message: 'Customer Name and Phone Number are required for Credit Sales!' });
        return;
      }
      if (customerPhone.length !== 10) {
        playSound('error');
        setTxStatus({ type: 'error', message: 'Phone number must be exactly 10 digits.' });
        return;
      }
      if (customerId && customerId.length !== 8) {
        playSound('error');
        setTxStatus({ type: 'error', message: 'National ID must be exactly 8 characters.' });
        return;
      }
    }

    const subtotal = cart.getSubtotal();
    const discount = cart.globalDiscount;
    const baseTotal = cart.getTotal();

    let taxAmount = 0;
    if (taxRate > 0) {
      if (taxType === 'EXCLUSIVE') {
        taxAmount = baseTotal * (taxRate / 100);
      } else {
        // INCLUSIVE
        taxAmount = baseTotal - (baseTotal / (1 + (taxRate / 100)));
      }
    }
    const checkFinalTotal = taxType === 'EXCLUSIVE' ? baseTotal + taxAmount : baseTotal;
    if (paymentMethod === 'CREDIT') {
      if (!hasFeature('creditsEnabled')) {
        playSound('error');
        setTxStatus({ type: 'error', message: 'Customer credit sales are not included in your current plan.' });
        return;
      }
      const initPay = Number(creditInitialPayment || 0);
      if (!Number.isFinite(initPay) || initPay < 0 || (checkFinalTotal > 0 && initPay >= checkFinalTotal)) {
        playSound('error');
        setTxStatus({ type: 'error', message: 'Initial credit payment must be 0 or less than the total bill.' });
        return;
      }
    }

    if (paymentMethod === 'CASH') {
      const paid = Number(amountPaid);
      if (paid < finalTotal) {
        playSound('error');
        setTxStatus({ type: 'error', message: `Amount paid (${settings.currency} ${paid.toLocaleString()}) cannot be less than the total (${settings.currency} ${finalTotal.toLocaleString()}).` });
        return;
      }
    }

    const invoiceNumber = generateInvoiceNumber();
    const txTimestamp = Date.now();
    const cartSnapshot = [...cart.items];
    const submittedPaid = paymentMethod === 'CREDIT'
      ? Number(creditInitialPayment || 0)
      : (paymentMethod === 'CASH' ? Number(amountPaid) : finalTotal);
    const creditCustName = paymentMethod === 'CREDIT' ? customerName : '';
    const creditCustPhone = paymentMethod === 'CREDIT' ? customerPhone : '';
    const creditCustId = paymentMethod === 'CREDIT' ? customerId : '';
    const creditDue = paymentMethod === 'CREDIT' ? (dueDate || '') : '';

    setIsSubmitting(true);
    beginTransactionWork();
    try {
      await addSale({
        createdAt: txTimestamp,
        invoiceNumber,
        sellingMode,
        cashier: useAuthStore.getState().user?.name || 'Staff',
        items: cartSnapshot.map(i => {
          const itemObj: Record<string, any> = {
            name: i.name,
            quantity: i.quantity,
            unitPrice: i.unitPrice,
            costPrice: i.costPrice || 0,
            productId: i.id,
            pricingMode: sellingMode,
            isService: !!i.isService,
            isOther: !!i.isOther,
          };
          if (i.category) {
            itemObj.category = i.category;
          } else if (i.isOther) {
            itemObj.category = 'Other';
          }
          if (i.materialsConsumed && i.materialsConsumed.length > 0) {
            itemObj.materialsConsumed = i.materialsConsumed;
          }
          return itemObj as any;
        }),
        subtotal,
        discount,
        taxAmount,
        taxName,
        taxType,
        total: finalTotal,
        paymentMethod,
        amountPaid: submittedPaid,
        customerName: creditCustName,
        customerPhone: creditCustPhone,
        customerId: creditCustId,
        dueDate: creditDue,
        isCredit: paymentMethod === 'CREDIT',
      });

      playSound('success');
      setTxStatus({ type: 'success', message: 'Transaction completed successfully!' });
      setTimeout(() => setTxStatus(null), 2000);

      setReceiptData({
        items: cartSnapshot,
        subtotal,
        discount,
        taxAmount,
        taxName,
        taxType,
        total: finalTotal,
        paymentMethod,
        amountPaid: submittedPaid,
        customerName: creditCustName,
        customerPhone: creditCustPhone,
        customerId: creditCustId,
        dueDate: creditDue,
        invoiceNumber,
        createdAt: txTimestamp,
        sellingMode,
      });

      const actuallyOnline =
        useSyncQueueStore.getState().isOnline &&
        (typeof navigator === 'undefined' || navigator.onLine);
      if (!actuallyOnline) {
        toast.success('Sale saved locally (Offline)', {
          description: 'Stored safely on this device and will auto-sync as soon as internet returns.'
        });
      } else {
        toast.success('Sale completed');
      }

      const currentStaff = useAuthStore.getState().user;
      dispatchSalePushNotification({
        type: 'SALE',
        invoiceNumber,
        cashierName: currentStaff?.name || 'Staff',
        cashierUid: currentStaff?.id,
        amount: finalTotal,
        paymentMethod,
        currency: settings.currency || 'MWK',
        itemCount: cartSnapshot.reduce((s, i) => s + i.quantity, 0),
      }).catch((e) => console.warn('Push notification dispatch notice:', e));

      cart.clearCart();
      setCustomerName('');
      setCustomerPhone('0');
      setCustomerId('');
      setDueDate('');
      setAmountPaid('');
      setCreditInitialPayment('');
    } catch (err: any) {
      if (err?.message === 'OFFLINE_QUEUED') {
        playSound('success');
        setTxStatus({ type: 'success', message: 'Sale saved offline and queued for sync!' });
        setTimeout(() => setTxStatus(null), 2000);
        setReceiptData({
          items: cartSnapshot,
          subtotal,
          discount,
          taxAmount,
          taxName,
          taxType,
          total: finalTotal,
          paymentMethod,
          amountPaid: submittedPaid,
          customerName: creditCustName,
          customerPhone: creditCustPhone,
          customerId: creditCustId,
          dueDate: creditDue,
          invoiceNumber,
          sellingMode,
        });
        toast.success('Sale saved (Offline)', {
          description: 'No internet detected. Sale stored locally and will sync automatically.'
        });
        cart.clearCart();
        setCustomerName('');
        setCustomerPhone('0');
        setCustomerId('');
        setDueDate('');
        setAmountPaid('');
        setCreditInitialPayment('');
      } else {
        playSound('error');
        const msg = err?.message || 'Sale rejected. Please verify item stock and try again.';
        setTxStatus({ type: 'error', message: msg });
        toast.error('Sale could not be completed', { description: msg });
      }
    } finally {
      endTransactionWork();
      setIsSubmitting(false);
    }
  };

  // Use a ref to keep the latest values without re-binding the event listener on every render
  const shortcutsRef = useRef({ handlePayNow, cart, showHeldCarts, setShowHeldCarts, isSubmitting, canSell: false, searchInputRef, receiptData, handleHoldCart: () => {} });
  useEffect(() => {
    shortcutsRef.current = {
      handlePayNow,
      cart,
      showHeldCarts,
      setShowHeldCarts,
      isSubmitting,
      canSell: cart.items.length > 0 && !isSubmitting && cartStockCheck.ok && cartModeCheck.ok,
      searchInputRef,
      receiptData,
      handleHoldCart,
    };
  });

  useEffect(() => {
    const handleKeyDown = (e: KeyboardEvent) => {
      const { handlePayNow, cart, showHeldCarts, setShowHeldCarts, canSell, searchInputRef, receiptData, handleHoldCart } = shortcutsRef.current;
      const tag = (e.target as HTMLElement)?.tagName?.toLowerCase();
      const isTyping = tag === 'input' || tag === 'textarea' || tag === 'select';

      if (e.key === 'F2') {
        e.preventDefault();
        searchInputRef.current?.focus();
      } else if (e.key === 'F8' || (e.key === 'Enter' && !isTyping && cart.items.length > 0 && !receiptData && !showHeldCarts)) {
        e.preventDefault();
        if (canSell) handlePayNow();
      } else if (e.key === 'F9') {
        e.preventDefault();
        if (cart.items.length > 0) {
          handleHoldCart();
        }
      } else if (e.key === 'F10') {
        e.preventDefault();
        cart.clearCart();
      } else if (e.key === 'Escape') {
        setShowHeldCarts(false);
      }
    };

    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, []);

  const handleRequestModeSwitch = (targetMode: SellingMode) => {
    if (targetMode === sellingMode) return;
    if (targetMode === 'WHOLESALE' && !wholesaleEnabled) {
      toast.error('Wholesale is disabled', { description: 'Enable Wholesale Selling in Business Settings first.' });
      return;
    }
    if (cart.items.length === 0) {
      cart.setSellingMode(targetMode);
      return;
    }
    const preview = previewModeSwitch(cart.items, products, targetMode, cart.globalDiscount);
    setModeSwitchPreview(preview);
  };

  const handleConfirmModeSwitch = () => {
    if (!modeSwitchPreview) return;
    const { targetMode, eligibleItems } = modeSwitchPreview;
    cart.replaceCartForMode(eligibleItems, targetMode);
    setModeSwitchPreview(null);
  };

  const handleAddProductToCart = (product: typeof products[number]): boolean => {
    const modePrice = getProductPriceForMode(product, sellingMode);
    if (modePrice === null) {
      playSound('error');
      toast.error(
        sellingMode === 'WHOLESALE' ? 'No Wholesale Price' : 'Wholesale Only Product',
        {
          description: sellingMode === 'WHOLESALE'
            ? `"${product.name}" is configured for Retail Only and cannot be added in Wholesale mode.`
            : `"${product.name}" is configured for Wholesale Only. Switch to Wholesale mode to sell it.`,
        },
      );
      return false;
    }

    const inCartDemand = getInCartDemandForProduct(product.id, cart.items);
    const availableStock = Math.max(0, Number(product.stock) || 0);
    if (!product.isService && (availableStock <= 0 || inCartDemand >= availableStock)) {
      playSound('error');
      toast.error('Insufficient stock', {
        description: availableStock <= 0
          ? `${product.name} is out of stock.`
          : `Maximum available (${availableStock}) already in cart.`,
      });
      return false;
    }

    const minWholesaleQty = sellingMode === 'WHOLESALE' ? getMinWholesaleQty(product) : null;
    const res = cart.addItem({
      id: product.id,
      name: product.name,
      sku: product.sku,
      unitPrice: modePrice,
      costPrice: product.costPrice || 0,
      quantity: 1,
      discount: 0,
      isService: product.isService,
      pricingMode: sellingMode,
      minWholesaleQty,
    });
    if (!res.ok) {
      playSound('error');
      toast.error('Stock limit reached', { description: res.error });
      return false;
    }
    return true;
  };

  const handleBarcodeScan = (scannedSku: string) => {
    // Find the product that matches the SKU exactly
    const product = products.find(p => p.sku === scannedSku);
    if (product) {
      if (handleAddProductToCart(product)) {
        toast.success('Added to cart', { description: product.name });
      }
    } else {
      toast.error('Product not found', { description: `No product matches SKU: ${scannedSku}` });
    }
    setSearchTerm('');
    setShowScanner(false);
  };

  const handleSearchKeyDown = (e: React.KeyboardEvent<HTMLInputElement>) => {
    if (e.key === 'Enter') {
      e.preventDefault();
      // Hardware scanners typically append 'Enter' after typing the barcode rapidly
      if (searchTerm) {
        handleBarcodeScan(searchTerm);
      }
    }
  };

  const handleHoldCart = () => {
    // Automatically generate a 4-digit order number for the held cart
    const orderNumber = Math.floor(1000 + Math.random() * 9000);
    const name = `Order #${orderNumber}`;
    
    cart.holdCart(user?.id || 'unknown', name);
    setPaymentMethod('CASH');
    toast.success('Cart held successfully', { description: name });
  };

  const productSectionRef = useRef<HTMLDivElement>(null);

  const handleNewSale = () => {
    if (window.innerWidth < 1024) {
      productSectionRef.current?.scrollIntoView({ behavior: 'smooth' });
      // Don't focus search on mobile — avoids triggering the virtual keyboard
    } else {
      // Only auto-focus search on desktop where there's a physical keyboard
      setTimeout(() => searchInputRef.current?.focus(), 100);
    }
  };

  return (
    <div className="flex h-full flex-col p-1.5 sm:p-3 md:p-4 bg-background">
      <div className="flex flex-wrap items-center justify-between gap-2 mb-2 md:mb-4 px-1 sm:px-0">
        <div className="flex flex-wrap items-center gap-3">
          <h1 className="text-xl md:text-3xl font-bold text-primary">Point of Sale</h1>
          {wholesaleEnabled && (
            <div className="inline-flex items-center bg-gray-100 border border-gray-200 rounded-xl p-1 shadow-xs" role="group" aria-label="Selling Mode">
              <button
                type="button"
                onClick={() => handleRequestModeSwitch('RETAIL')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold tracking-wide transition cursor-pointer ${
                  sellingMode === 'RETAIL'
                    ? 'bg-primary text-white shadow-sm'
                    : 'text-gray-600 hover:text-gray-900'
                }`}
              >
                RETAIL
              </button>
              <button
                type="button"
                onClick={() => handleRequestModeSwitch('WHOLESALE')}
                className={`px-3 py-1.5 rounded-lg text-xs font-extrabold tracking-wide transition flex items-center gap-1 cursor-pointer ${
                  sellingMode === 'WHOLESALE'
                    ? 'bg-indigo-600 text-white shadow-sm'
                    : 'text-gray-600 hover:text-indigo-700'
                }`}
              >
                <Layers size={13} /> WHOLESALE
              </button>
            </div>
          )}
        </div>
        {/* Manual savings target button — tap to see today's remittance without waiting for notification */}
        {settings.dailySavingsEnabled !== false && (
          <button
            type="button"
            onClick={() => setShowTargetModal(true)}
            className="flex items-center gap-1.5 px-3 py-1.5 bg-emerald-50 hover:bg-emerald-100 active:scale-95 border border-emerald-200 text-emerald-700 rounded-xl font-bold text-xs transition cursor-pointer shrink-0 shadow-xs"
            title="Check today's savings remittance target"
          >
            <PiggyBank size={14} />
            Target
          </button>
        )}
      </div>

      {/* Manual Savings Target Modal for POS */}
      {showTargetModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-black/50 backdrop-blur-sm p-4"
          onClick={() => setShowTargetModal(false)}
        >
          <div
            className="bg-slate-900 text-white border-2 border-emerald-500/80 rounded-2xl p-5 shadow-2xl w-full max-w-sm flex flex-col gap-3 animate-in fade-in slide-in-from-bottom-4"
            onClick={e => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <span className="p-1.5 bg-emerald-500/20 text-emerald-400 rounded-lg">
                  <PiggyBank size={18} />
                </span>
                <span className="font-bold text-xs uppercase tracking-wider text-slate-200">
                  Daily Savings Target
                </span>
              </div>
              <span className="text-[10px] font-bold bg-amber-400/20 text-amber-300 border border-amber-400/30 px-2 py-0.5 rounded-full">
                {new Date().toLocaleDateString('en-GB', { day: '2-digit', month: 'short' })}
              </span>
            </div>

            <div className="bg-slate-950/90 rounded-xl p-4 border border-emerald-500/40 text-center shadow-inner">
              <span className="text-[10px] font-bold uppercase tracking-wider text-slate-400 block mb-1">
                Exact Remittance Amount
              </span>
              {posFinancials.dailySavingsTarget > 0 ? (
                <div className="text-3xl font-black font-mono text-emerald-400 tracking-tight">
                  {settings.currency} {posFinancials.dailySavingsTarget.toLocaleString()}
                </div>
              ) : (
                <div className="text-sm font-semibold text-slate-400 py-2">
                  No savings target yet for today.
                </div>
              )}
              {posFinancials.dailySavingsTarget > 0 && (
                <div className="text-[10px] text-slate-500 mt-1">
                  Daily remittance target for today
                </div>
              )}
            </div>

            {/* Executive Appreciation Token */}
            {posFinancials.dailySavingsTarget > 0 && (() => {
              const appr = getRemittanceAppreciation(posFinancials.dailySavingsTarget, user?.name, settings.currency);
              return (
                <div className="flex flex-col items-center gap-1.5 py-1">
                  <span className="text-xs font-bold bg-amber-400/15 text-amber-300 border border-amber-400/30 px-3 py-1 rounded-full">
                    {appr.badge}
                  </span>
                  <span className="text-sm font-bold text-slate-100 text-center">{appr.headline}</span>
                  <span className="text-[10px] text-slate-500 font-mono">{appr.refCode}</span>
                </div>
              );
            })()}

            <div className="flex items-center justify-between pt-0.5">
              <span className="text-[11px] text-slate-400">
                Please remit this exact amount.
              </span>
              <button
                type="button"
                onClick={() => setShowTargetModal(false)}
                className="px-4 py-1.5 bg-emerald-600 hover:bg-emerald-500 text-white rounded-xl font-bold text-xs transition cursor-pointer shadow-xs active:scale-95"
              >
                Got It
              </button>
            </div>
          </div>
        </div>
      )}
      
      {errorMsg && (
        <div className="mb-4 p-3 bg-red-100 border border-red-300 text-red-800 rounded-lg flex items-center gap-2">
          <AlertCircle size={20} />
          <span className="font-medium text-sm">{errorMsg}</span>
        </div>
      )}

      <div className="flex flex-col lg:flex-row flex-1 gap-4 lg:gap-6 overflow-y-auto lg:overflow-hidden pb-20 md:pb-0">
        {/* Product Selection Area */}
        <div ref={productSectionRef} className="flex-1 bg-card rounded-lg shadow-xs sm:shadow border p-2 sm:p-4 flex flex-col min-h-[500px] lg:min-h-0">
          <div className="relative mb-3 flex items-center">
            <Search className="absolute left-3 top-3 text-gray-400" size={20} />
            <input
              ref={searchInputRef}
              type="text"
              placeholder="Search products or services by name or SKU... (F2)"
              className="w-full pl-10 pr-12 py-2 border rounded-md focus:ring-2 focus:ring-primary outline-none"
              value={searchTerm}
              onChange={e => setSearchTerm(e.target.value)}
              onKeyDown={handleSearchKeyDown}
            />
            <button 
              onClick={() => setShowScanner(true)}
              className="absolute right-2 top-2 p-1 text-gray-500 hover:text-primary hover:bg-blue-50 rounded transition"
              title="Scan Barcode"
            >
              <ScanLine size={20} />
            </button>
          </div>

          {showScanner && (
            <BarcodeScanner 
              onScan={handleBarcodeScan} 
              onClose={() => setShowScanner(false)} 
            />
          )}

          {/* Category Tabs & Quick Action Rows */}
          {/* Mobile View: 2 structured non-scrollable rows without truncation */}
          <div className="flex flex-col gap-1.5 mb-3 md:hidden">
            {/* Row 1: Product Categories - 4 equal columns wrapping cleanly */}
            <div className="grid grid-cols-4 gap-1 w-full">
              {categories.map(c => (
                <button
                  key={c}
                  type="button"
                  onClick={() => setCatFilter(c)}
                  className={`w-full py-1.5 px-1 text-center rounded-xl text-[10px] xs:text-[11px] sm:text-xs font-semibold leading-tight break-words transition flex items-center justify-center min-h-[38px] ${
                    catFilter === c
                      ? 'bg-primary text-white shadow-xs'
                      : 'bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-200/60'
                  }`}
                  title={c}
                >
                  {c}
                </button>
              ))}
            </div>

            {/* Row 2: Stationery Services (if enabled) */}
            {stationeryEnabled && stationeryServices.length > 0 && (
              <div className="grid grid-cols-1 gap-1.5 w-full">
                <button
                  type="button"
                  onClick={() => setCatFilter('Stationery Services')}
                  className={`w-full py-2 px-1.5 rounded-xl text-[11px] sm:text-xs font-bold transition flex items-center justify-center gap-1.5 border shadow-xs min-h-[38px] leading-tight ${
                    catFilter === 'Stationery Services'
                      ? 'bg-blue-600 text-white border-blue-600'
                      : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'
                  }`}
                >
                  <Printer size={13} className="shrink-0" /> <span>Stationery Services</span>
                </button>
              </div>
            )}
          </div>

          {/* Desktop View: Single continuous row as before */}
          <div className="hidden md:flex gap-2 flex-wrap mb-3 items-center">
            {categories.map(c => (
              <button
                key={c}
                type="button"
                onClick={() => setCatFilter(c)}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition ${
                  catFilter === c
                    ? 'bg-primary text-white shadow-xs'
                    : 'bg-gray-100 text-gray-700 hover:bg-gray-200 border border-gray-200/60'
                }`}
              >
                {c}
              </button>
            ))}
            {stationeryEnabled && stationeryServices.length > 0 && (
              <button
                type="button"
                onClick={() => setCatFilter('Stationery Services')}
                className={`px-3 py-1 rounded-full text-xs font-semibold transition flex items-center gap-1.5 border shadow-xs ${
                  catFilter === 'Stationery Services'
                    ? 'bg-blue-600 text-white border-blue-600'
                    : 'bg-blue-50 text-blue-700 hover:bg-blue-100 border-blue-200'
                }`}
              >
                <Printer size={12} /> Stationery Services
              </button>
            )}
          </div>
          
          <div className="flex-1 overflow-auto grid grid-cols-[repeat(auto-fill,minmax(180px,1fr))] gap-3 auto-rows-max">
            {productsLoading ? (
              Array.from({ length: 8 }).map((_, i) => (
                <div key={i} className="border p-3 rounded-lg h-32 bg-gray-100 animate-pulse">
                  <div className="h-4 bg-gray-200 rounded w-3/4 mb-2"></div>
                  <div className="h-3 bg-gray-200 rounded w-1/2 mb-4"></div>
                  <div className="h-5 bg-gray-200 rounded w-1/3 mt-auto"></div>
                </div>
              ))
            ) : (filteredProducts.length === 0 && filteredStationeryServices.length === 0) ? (
              <div className="col-span-4 text-center py-12 text-gray-400">No items found.</div>
            ) : (
              <>
                {filteredProducts.map(product => {
                  const inCartDemand = getInCartDemandForProduct(product.id, cart.items);
                  const availableStock = Math.max(0, Number(product.stock) || 0);
                  const outOfStock = !product.isService && (availableStock <= 0 || inCartDemand >= availableStock);
                  const modePrice = getProductPriceForMode(product, sellingMode);
                  const isModeEligible = modePrice !== null;
                  const minWsQty = sellingMode === 'WHOLESALE' ? getMinWholesaleQty(product) : 1;
                  const isDisabled = outOfStock || !isModeEligible;
                  const hasWholesaleOpt = wholesaleEnabled && isProductWholesaleAvailable(product);
                  return (
                    <button
                      type="button"
                      key={product.id}
                      disabled={isDisabled}
                      onClick={() => {
                        if (handleAddProductToCart(product)) {
                          setSearchTerm('');
                        }
                      }}
                      className={`border p-3 rounded-lg flex flex-col justify-between h-36 text-left transition ${
                        !isModeEligible
                          ? 'opacity-60 cursor-not-allowed bg-gray-50 border-dashed border-gray-300'
                          : outOfStock
                            ? 'opacity-50 cursor-not-allowed bg-gray-50'
                            : sellingMode === 'WHOLESALE'
                              ? 'cursor-pointer hover:border-indigo-500 hover:shadow-md bg-white border-indigo-100'
                              : 'cursor-pointer hover:border-primary hover:shadow-md bg-white'
                      }`}
                    >
                      <div className="w-full">
                        <div className="flex items-start justify-between gap-1">
                          <h3 className="font-semibold text-sm line-clamp-2">{product.name}</h3>
                          {hasWholesaleOpt && sellingMode === 'RETAIL' && (
                            <span className="shrink-0 text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-50 text-indigo-700 border border-indigo-200">
                              WS
                            </span>
                          )}
                        </div>
                        <span className="text-xs text-gray-500">{product.sku}</span>
                      </div>
                      <div className="flex justify-between items-end w-full gap-1">
                        <div>
                          {isModeEligible ? (
                            <div className={`font-bold text-sm ${sellingMode === 'WHOLESALE' ? 'text-indigo-700' : 'text-primary'}`}>
                              {settings.currency} {modePrice.toLocaleString()}
                            </div>
                          ) : (
                            <span className="inline-block text-[11px] font-bold px-2 py-0.5 rounded bg-amber-50 text-amber-800 border border-amber-200">
                              {sellingMode === 'WHOLESALE' ? 'Retail Only' : 'Wholesale Only'}
                            </span>
                          )}
                          {isModeEligible && sellingMode === 'WHOLESALE' && minWsQty > 1 && (
                            <div className="text-[10px] font-semibold text-indigo-600">
                              Min: {minWsQty} {product.unit || 'pcs'}
                            </div>
                          )}
                        </div>
                        {!product.isService && (
                          <span className={`px-2 py-0.5 rounded-full text-xs font-semibold shrink-0 ${
                            (!product.isEquipment && product.stock <= product.reorderLevel) ? 'bg-red-100 text-red-600' : 'bg-green-100 text-green-600'
                          }`}>
                            {product.isEquipment ? `Asset: ${product.stock}` : `${product.stock} in stock`}
                          </span>
                        )}
                        {product.isService && <span className="text-xs bg-purple-100 text-purple-600 px-1.5 py-0.5 rounded-full">Service</span>}
                      </div>
                      {outOfStock && isModeEligible && (
                        <div className="text-xs text-red-500 font-semibold text-center w-full">
                          {availableStock <= 0 ? 'Out of Stock' : `Max in Cart (${inCartDemand}/${availableStock})`}
                        </div>
                      )}
                    </button>
                  );
                })}

                {/* Stationery Service Cards */}
                {filteredStationeryServices.map(svc => {
                  const svcOutOfStock = svc.materialsUsed.some((mat) => {
                    const prod = productMap.get(mat.inventoryItemId);
                    if (!prod || prod.isService) return false;
                    return getRemainingStockForProduct(prod, cart.items) < (Number(mat.quantityPerUnit) || 0);
                  });
                  return (
                    <button
                      type="button"
                      key={svc.id}
                      disabled={svcOutOfStock}
                      onClick={() => handleAddStationeryToCart(svc)}
                      className={`border-2 p-3 rounded-lg flex flex-col justify-between h-32 text-left transition ${
                        svcOutOfStock
                          ? 'border-gray-200 bg-gray-50 opacity-50 cursor-not-allowed'
                          : 'border-blue-200 cursor-pointer hover:border-blue-500 hover:shadow-md bg-blue-50'
                      }`}
                    >
                      <div className="w-full">
                        <div className="flex items-center gap-1 mb-0.5">
                          <Printer size={12} className="text-blue-600" />
                          <span className="text-[10px] font-semibold text-blue-600 uppercase">Stationery</span>
                        </div>
                        <h3 className="font-semibold text-sm line-clamp-2">{svc.serviceName}</h3>
                      </div>
                      <div className="flex justify-between items-end w-full">
                        <div className="font-bold text-blue-700 text-sm">{settings.currency} {svc.sellingPrice.toLocaleString()}/{svc.unit || 'unit'}</div>
                        {!svcOutOfStock && <Plus size={16} className="text-blue-500" />}
                      </div>
                      {svcOutOfStock && (
                        <div className="text-xs text-red-500 font-semibold text-center w-full">Material Out of Stock</div>
                      )}
                    </button>
                  );
                })}
              </>
            )}
          </div>
        </div>
        
        {/* Cart & Checkout Area */}
        <div ref={cartSectionRef} className="w-full lg:w-[400px] bg-card rounded-lg shadow border flex flex-col flex-shrink-0 min-h-[600px] lg:min-h-0">
          <div className={`p-4 border-b rounded-t-lg flex justify-between items-center ${sellingMode === 'WHOLESALE' ? 'bg-indigo-50/80 border-indigo-200' : 'bg-gray-50'}`}>
            <div className="flex items-center gap-2">
              <h2 className="font-bold text-lg">Current Sale</h2>
              {wholesaleEnabled && (
                <span className={`text-[11px] font-extrabold px-2 py-0.5 rounded-full border ${
                  sellingMode === 'WHOLESALE'
                    ? 'bg-indigo-600 text-white border-indigo-600'
                    : 'bg-blue-100 text-blue-800 border-blue-200'
                }`}>
                  {sellingMode === 'WHOLESALE' ? 'WHOLESALE' : 'RETAIL'}
                </span>
              )}
            </div>
            <div className="flex gap-2">
              {cart.heldCarts.length > 0 && (
                <button 
                  onClick={() => setShowHeldCarts(true)}
                  className="flex items-center gap-1 text-sm bg-blue-100 text-blue-700 px-2 py-1 rounded hover:bg-blue-200 transition font-medium"
                >
                  <Clock size={16} />
                  <span>{cart.heldCarts.length} Held</span>
                </button>
              )}
            </div>
          </div>
          
          <div className="flex-1 overflow-auto p-4 space-y-4">
            {cart.items.length === 0 ? (
              <div className="text-center text-gray-500 mt-10">Cart is empty</div>
            ) : (
              cart.items.map((item: CartItem) => {
                const maxAllowedQty = getMaxAllowedQuantityForCartItem(item, cart.items, products);
                const canIncrement = canIncrementCartItem(item, cart.items, products);
                const isOverStock = Number.isFinite(maxAllowedQty) && item.quantity > maxAllowedQty;
                const isAtStockLimit = Number.isFinite(maxAllowedQty) && item.quantity >= maxAllowedQty;
                const itemIssue = cartModeCheck.issues.find((iss) => iss.itemId === item.id);
                const canQuickSetMin =
                  itemIssue?.reason === 'BELOW_MIN_WHOLESALE_QTY' &&
                  itemIssue.minQty !== undefined &&
                  (!Number.isFinite(maxAllowedQty) || maxAllowedQty >= itemIssue.minQty);
                return (
                <div key={item.id} className={`flex justify-between items-start border-b pb-4 ${isOverStock || (itemIssue && itemIssue.reason !== 'BELOW_MIN_WHOLESALE_QTY') ? 'bg-red-50/80 -mx-2 px-2 py-2 rounded-lg border-red-200' : ''}`}>
                  <div className="flex-1">
                    <h4 className="font-medium">{item.name}</h4>
                    <div className="text-sm text-gray-500">
                      {settings.currency} {item.unitPrice.toLocaleString()}
                      {sellingMode === 'WHOLESALE' && item.minWholesaleQty && item.minWholesaleQty > 1 && (
                        <span className="ml-2 text-[11px] font-semibold text-indigo-700">(Min {item.minWholesaleQty})</span>
                      )}
                    </div>
                    {itemIssue && (
                      <div className="mt-1 space-y-1">
                        {itemIssue.reason !== 'BELOW_MIN_WHOLESALE_QTY' && (
                          <div className="text-[11px] font-semibold text-red-700">
                            {itemIssue.message}
                          </div>
                        )}
                        {canQuickSetMin && itemIssue.minQty && (
                          <button
                            type="button"
                            onClick={() => {
                              const res = cart.updateQuantity(item.id, itemIssue.minQty!);
                              if (!res.ok) toast.error('Cannot set minimum quantity', { description: res.error });
                            }}
                            className="text-[11px] font-bold px-2 py-0.5 rounded bg-indigo-600 text-white hover:bg-indigo-700 transition"
                          >
                            Set Qty to {itemIssue.minQty}
                          </button>
                        )}
                      </div>
                    )}
                    {isAtStockLimit && (
                      <div className={`text-[11px] font-semibold mt-0.5 ${isOverStock ? 'text-red-600' : 'text-amber-600'}`}>
                        {isOverStock
                          ? `Exceeds stock (${item.quantity} > ${maxAllowedQty} available)`
                          : `Max stock reached (${item.quantity}/${maxAllowedQty})`}
                      </div>
                    )}
                    <div className="flex items-center gap-2 mt-2">
                      <button
                        type="button"
                        disabled={item.quantity <= 1}
                        onClick={() => cart.updateQuantity(item.id, item.quantity - 1)}
                        className="p-1 bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-40 disabled:cursor-not-allowed"
                      >
                        <Minus size={16} />
                      </button>
                      <input 
                        type="number"
                        min={1}
                        max={Number.isFinite(maxAllowedQty) ? maxAllowedQty : undefined}
                        value={item.quantity} 
                        onChange={(e) => {
                          const nextQty = Math.max(1, Math.floor(Number(e.target.value) || 1));
                          const res = cart.updateQuantity(item.id, nextQty);
                          if (!res.ok) {
                            playSound('error');
                            toast.error('Stock limit reached', { description: res.error });
                          }
                        }}
                        onFocus={(e) => e.target.select()}
                        className={`w-12 text-center font-medium border rounded outline-none p-1 no-spinners ${isOverStock ? 'border-red-400 text-red-700 bg-white' : ''}`}
                      />
                      <button
                        type="button"
                        disabled={!canIncrement}
                        onClick={() => {
                          const res = cart.updateQuantity(item.id, item.quantity + 1);
                          if (!res.ok) {
                            playSound('error');
                            toast.error('Stock limit reached', { description: res.error });
                          }
                        }}
                        className="p-1 bg-gray-100 rounded hover:bg-gray-200 disabled:opacity-40 disabled:cursor-not-allowed disabled:hover:bg-gray-100"
                        title={canIncrement ? 'Increase quantity' : 'Maximum available stock reached'}
                      >
                        <Plus size={16} />
                      </button>
                    </div>
                  </div>
                  <div className="flex flex-col items-end justify-between ml-4">
                    <button onClick={() => cart.removeItem(item.id)} className="text-red-500 hover:text-red-700">
                      <Trash2 size={18} />
                    </button>
                    <div className="font-bold mt-4 text-right">
                      {settings.currency} {((item.unitPrice * item.quantity) - item.discount).toLocaleString()}
                    </div>
                  </div>
                </div>
                );
              })
            )}
          </div>
          
          <div className="border-t bg-gray-50 rounded-b-lg flex flex-col flex-shrink-0">
            <div className="p-4 overflow-y-auto max-h-[45vh] space-y-4">
              <div className="space-y-2">
                <div className="flex justify-between text-gray-600">
                  <span>Subtotal</span>
                  <span>{settings.currency} {cart.getSubtotal().toLocaleString()}</span>
                </div>
                <div className="flex justify-between items-center text-gray-600">
                  <span>Discount</span>
                  <div className="flex items-center gap-1">
                    <span className="text-sm">{settings.currency}</span>
                    <input 
                      type="number"
                      value={cart.globalDiscount || ''}
                      onChange={e => cart.setGlobalDiscount(parseFloat(e.target.value) || 0)}
                      onFocus={e => e.target.select()}
                      className="w-24 text-right border rounded px-2 py-1 text-sm outline-none focus:ring-1 focus:ring-primary"
                      placeholder="0"
                      min={0}
                    />
                  </div>
                </div>
                
                {(() => {
                  const baseTotal = cart.getTotal();
                  let taxAmount = 0;
                  let finalTotal = baseTotal;

                  if (taxRate > 0) {
                    if (taxType === 'EXCLUSIVE') {
                      taxAmount = baseTotal * (taxRate / 100);
                      finalTotal = baseTotal + taxAmount;
                      return (
                        <>
                          <div className="flex justify-between text-gray-600">
                            <span>{taxName} ({taxRate}%)</span>
                            <span>{settings.currency} {taxAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                          </div>
                          <div className="flex justify-between font-bold text-2xl text-primary pt-2 border-t mt-2">
                            <span>Total</span>
                            <span>{settings.currency} {finalTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                          </div>
                        </>
                      );
                    } else {
                      taxAmount = baseTotal - (baseTotal / (1 + (taxRate / 100)));
                      return (
                        <>
                          <div className="flex justify-between text-gray-500 text-sm">
                            <span>Includes {taxName} ({taxRate}%)</span>
                            <span>{settings.currency} {taxAmount.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                          </div>
                          <div className="flex justify-between font-bold text-2xl text-primary pt-2 border-t mt-2">
                            <span>Total</span>
                            <span>{settings.currency} {finalTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                          </div>
                        </>
                      );
                    }
                  }

                  return (
                    <div className="flex justify-between font-bold text-2xl text-primary pt-2 border-t mt-2">
                      <span>Total</span>
                      <span>{settings.currency} {finalTotal.toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                    </div>
                  );
                })()}


              </div>

              {/* Payment Method Selector */}
              <div className="space-y-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-600 mb-2">Payment Method</label>
                  <div className="grid grid-cols-2 gap-2">
                    <button 
                      onClick={() => setPaymentMethod('CASH')}
                      className={`py-2 px-3 text-sm font-bold rounded-lg border-2 transition ${paymentMethod === 'CASH' ? 'border-primary bg-blue-50 text-primary' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
                    >
                      Cash
                    </button>
                    <button 
                      onClick={() => setPaymentMethod('MOMO_AIRTEL')}
                      className={`py-2 px-3 text-sm font-bold rounded-lg border-2 transition ${paymentMethod.startsWith('MOMO') ? 'border-primary bg-blue-50 text-primary' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
                    >
                      MoMo
                    </button>
                    <button 
                      onClick={() => setPaymentMethod('BANK_NBS')}
                      className={`py-2 px-3 text-sm font-bold rounded-lg border-2 transition ${paymentMethod.startsWith('BANK') ? 'border-primary bg-blue-50 text-primary' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
                    >
                      Bank
                    </button>
                    {hasFeature('creditsEnabled') && (
                      <button 
                        onClick={() => setPaymentMethod('CREDIT')}
                        className={`py-2 px-3 text-sm font-bold rounded-lg border-2 transition ${paymentMethod === 'CREDIT' ? 'border-primary bg-blue-50 text-primary' : 'border-gray-200 text-gray-600 hover:border-gray-300'}`}
                      >
                        Credit
                      </button>
                    )}
                  </div>
                </div>

                {/* Conditional MoMo Sub-Selector */}
                {paymentMethod.startsWith('MOMO') && (
                  <div className="flex gap-2 p-2 bg-blue-50 rounded-lg border border-blue-100">
                    <button 
                      onClick={() => setPaymentMethod('MOMO_AIRTEL')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-md transition ${paymentMethod === 'MOMO_AIRTEL' ? 'bg-red-500 text-white shadow-sm' : 'bg-white text-red-600 border border-red-200 hover:bg-red-50'}`}
                    >
                      Airtel Money
                    </button>
                    <button 
                      onClick={() => setPaymentMethod('MOMO_MPAMBA')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-md transition ${paymentMethod === 'MOMO_MPAMBA' ? 'bg-green-600 text-white shadow-sm' : 'bg-white text-green-700 border border-green-200 hover:bg-green-50'}`}
                    >
                      TNM Mpamba
                    </button>
                  </div>
                )}

                {/* Conditional Bank Sub-Selector */}
                {paymentMethod.startsWith('BANK') && (
                  <div className="flex gap-2 p-2 bg-blue-50 rounded-lg border border-blue-100">
                    <button 
                      onClick={() => setPaymentMethod('BANK_NBS')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-md transition ${paymentMethod === 'BANK_NBS' ? 'bg-red-600 text-white shadow-sm' : 'bg-white text-red-700 border border-red-200 hover:bg-red-50'}`}
                    >
                      NBS Bank
                    </button>
                    <button 
                      onClick={() => setPaymentMethod('BANK_NBM')}
                      className={`flex-1 py-1.5 text-xs font-bold rounded-md transition ${paymentMethod === 'BANK_NBM' ? 'bg-blue-600 text-white shadow-sm' : 'bg-white text-blue-700 border border-blue-200 hover:bg-blue-50'}`}
                    >
                      National Bank (NBM)
                    </button>
                  </div>
                )}

                {/* Conditional Credit Sale Inputs */}
                {paymentMethod === 'CREDIT' && (
                  <div className="p-3 bg-amber-50 border border-amber-200 rounded-lg space-y-2.5">
                    <div className="text-xs font-bold text-amber-800 uppercase tracking-wider mb-1">Credit Customer Details</div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Customer Full Name *</label>
                      <input 
                        type="text" 
                        placeholder="e.g. John Doe" 
                        className="w-full p-2 text-sm border rounded bg-white"
                        value={customerName}
                        onChange={e => setCustomerName(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handlePayNow()}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Phone Number * (10 digits)</label>
                      <input 
                        type="tel" 
                        placeholder="e.g. 0991234567" 
                        className="w-full p-2 text-sm border rounded bg-white"
                        value={customerPhone}
                        onChange={e => {
                          let val = e.target.value.replace(/\D/g, '');
                          // Ensure starts with 0
                          if (!val.startsWith('0')) val = '0' + val;
                          // Max 10 digits
                          if (val.length > 10) val = val.slice(0, 10);
                          setCustomerPhone(val);
                        }}
                        onKeyDown={e => e.key === 'Enter' && handlePayNow()}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">National ID <span className="font-normal text-gray-500">(8 chars, optional)</span></label>
                      <input 
                        type="text" 
                        placeholder="e.g. A1B2C3D4" 
                        className="w-full p-2 text-sm border rounded bg-white uppercase tracking-widest"
                        maxLength={8}
                        value={customerId}
                        onChange={e => {
                          // Only allow letters and numbers, auto uppercase
                          const val = e.target.value.replace(/[^a-zA-Z0-9]/g, '').toUpperCase();
                          setCustomerId(val);
                        }}
                        onKeyDown={e => e.key === 'Enter' && handlePayNow()}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Payment Due Date</label>
                      <input 
                        type="date" 
                        className="w-full p-2 text-sm border rounded text-gray-600 bg-white"
                        value={dueDate}
                        onChange={e => setDueDate(e.target.value)}
                        onKeyDown={e => e.key === 'Enter' && handlePayNow()}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Initial Payment Amount (Optional)</label>
                      <input 
                        type="number" 
                        placeholder={`e.g. 5000`} 
                        className="w-full p-2 text-sm border rounded bg-white"
                        value={creditInitialPayment}
                        onChange={e => setCreditInitialPayment(e.target.value === '' ? '' : Number(e.target.value))}
                        onFocus={e => e.target.select()}
                        onKeyDown={e => e.key === 'Enter' && handlePayNow()}
                      />
                    </div>
                  </div>
                )}

                {/* Cash Payment Details */}
                {paymentMethod === 'CASH' && (
                  <div className="p-3 bg-green-50 border border-green-200 rounded-lg space-y-2">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">Amount Paid ({settings.currency})</label>
                      <input 
                        type="number" 
                        placeholder="e.g. 10000" 
                        className="w-full p-2 text-sm border border-green-300 rounded font-bold"
                        value={amountPaid}
                        onChange={e => setAmountPaid(e.target.value === '' ? '' : Number(e.target.value))}
                        onFocus={e => e.target.select()}
                        onKeyDown={e => e.key === 'Enter' && handlePayNow()}
                      />
                      <div className="flex gap-2 mt-2">
                        {(() => {
                          const total = taxType === 'EXCLUSIVE' ? cart.getTotal() * (1 + taxRate/100) : cart.getTotal();
                          if (total <= 0) return null;
                          const denominations = total < 100
                            ? [5, 10, 20, 50, 100, 200, 500, 1000]
                            : [1000, 2000, 5000, 10000, 15000, 20000, 50000, 100000, 200000];
                          const opts = denominations.filter(d => d > total).slice(0, 3);
                          return opts.map(opt => (
                            <button
                              key={opt}
                              type="button"
                              onClick={() => setAmountPaid(opt)}
                              className="flex-1 bg-white border border-green-300 text-green-700 text-xs font-bold py-1.5 rounded hover:bg-green-100 transition shadow-sm"
                            >
                              {opt.toLocaleString()}
                            </button>
                          ));
                        })()}
                      </div>
                    </div>
                    {amountPaid !== '' && Number(amountPaid) >= (taxType === 'EXCLUSIVE' ? cart.getTotal() * (1 + taxRate/100) : cart.getTotal()) && (
                      <div className="flex justify-between items-center text-sm font-bold text-green-700 bg-green-100 p-2 rounded">
                        <span>Change Due:</span>
                        <span className="text-lg">{settings.currency} {(Number(amountPaid) - (taxType === 'EXCLUSIVE' ? cart.getTotal() * (1 + taxRate/100) : cart.getTotal())).toLocaleString(undefined, { maximumFractionDigits: 2 })}</span>
                      </div>
                    )}
                  </div>
                )}
              </div>
            </div>
            
            {cart.items.length > 0 && !cartStockCheck.ok && (
              <div className="mx-4 mt-2 p-2.5 bg-red-50 border border-red-300 text-red-700 rounded-lg text-xs font-semibold flex items-center gap-2">
                <AlertCircle size={16} className="shrink-0" />
                <span>{cartStockCheck.error}</span>
              </div>
            )}

            {cart.items.length > 0 && visibleCartModeIssues.length > 0 && (
              <div className="mx-4 mt-2 p-2.5 bg-amber-50 border border-amber-300 text-amber-900 rounded-lg text-xs font-semibold flex items-start justify-between gap-2">
                <div className="flex items-start gap-2">
                  <AlertCircle size={16} className="shrink-0 text-amber-700 mt-0.5" />
                  <span>{visibleCartModeError}</span>
                </div>
                {sellingMode === 'WHOLESALE' && (
                  <button
                    type="button"
                    onClick={() => handleRequestModeSwitch('RETAIL')}
                    className="shrink-0 px-2 py-1 rounded bg-amber-700 text-white text-[11px] font-bold hover:bg-amber-800 transition"
                  >
                    Use Retail
                  </button>
                )}
              </div>
            )}

            <div ref={cartActionsRef} className="p-4 border-t grid grid-cols-3 gap-2 bg-gray-100 rounded-b-lg">
              <button 
                onClick={cart.clearCart}
                className="p-3 border text-gray-700 rounded-lg font-medium hover:bg-gray-100 transition flex flex-col items-center justify-center gap-1"
              >
                <span>Clear</span>
                <span className="text-[10px] text-gray-500 bg-gray-200 px-1.5 py-0.5 rounded">F10</span>
              </button>
              <button 
                onClick={handleHoldCart}
                disabled={cart.items.length === 0}
                className="p-3 border text-amber-700 border-amber-200 bg-amber-50 rounded-lg font-medium hover:bg-amber-100 transition disabled:opacity-50 flex flex-col items-center justify-center gap-1"
              >
                <div className="flex items-center justify-center gap-1">
                  <Save size={18} />
                  Hold
                </div>
                <span className="text-[10px] text-amber-600 bg-amber-200 px-1.5 py-0.5 rounded">F9</span>
              </button>
              <button 
                onClick={handlePayNow}
                className={`p-3 text-white rounded-lg font-bold transition shadow-md disabled:opacity-50 disabled:cursor-not-allowed flex flex-col items-center justify-center gap-1 ${
                  paymentMethod === 'CREDIT' ? 'bg-amber-600 hover:bg-amber-700' : 'bg-primary hover:bg-blue-700'
                }`}
                disabled={cart.items.length === 0 || isSubmitting || !cartStockCheck.ok || !cartModeCheck.ok}
              >
                <span>{isSubmitting ? 'Processing...' : paymentMethod === 'CREDIT' ? 'Complete Credit Sale' : 'Pay Now'}</span>
                <span className="text-[10px] bg-white/20 px-1.5 py-0.5 rounded text-white font-normal">F8</span>
              </button>
            </div>
          </div>
        </div>
      </div>

      {/* Held Carts Modal */}
      {showHeldCarts && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowHeldCarts(false)}>
          <div className="bg-white rounded-lg shadow-xl w-full max-w-md flex flex-col max-h-[80vh]" onClick={e => e.stopPropagation()}>
            <div className="flex justify-between items-center p-4 border-b">
              <h2 className="font-bold text-lg flex items-center gap-2">
                <Clock size={20} className="text-primary" />
                Held Carts
              </h2>
              <button onClick={() => setShowHeldCarts(false)} className="text-gray-500 hover:bg-gray-100 p-1 rounded-full">
                <X size={20} />
              </button>
            </div>
            
            <div className="p-4 overflow-y-auto flex-1 space-y-3">
              {cart.heldCarts.length === 0 ? (
                <div className="text-center py-8 text-gray-500">No held carts.</div>
              ) : (
                cart.heldCarts.map(hc => (
                  <div key={hc.id} className="border rounded-lg p-3 hover:border-primary transition group">
                    <div className="flex justify-between items-start mb-2">
                      <div>
                        <div className="font-bold flex items-center gap-2">
                          <span>{hc.name}</span>
                          {hc.sellingMode === 'WHOLESALE' && (
                            <span className="text-[10px] font-bold px-1.5 py-0.5 rounded bg-indigo-100 text-indigo-700">Wholesale</span>
                          )}
                        </div>
                        <div className="text-xs text-gray-500">{new Date(hc.timestamp).toLocaleTimeString()} - {hc.items.length} items</div>
                      </div>
                      <div className="font-bold text-primary">{settings.currency} {(hc.items.reduce((s, i) => s + (i.unitPrice * i.quantity) - i.discount, 0) - hc.globalDiscount).toLocaleString()}</div>
                    </div>
                    
                    <div className="flex gap-2 mt-3">
                      {cart.items.length > 0 ? (
                        <div className="flex gap-2">
                          <button 
                            onClick={() => {
                              handleHoldCart();
                              const res = cart.restoreCart(user?.id || 'unknown', hc.id);
                              if (!res.ok) toast.error('Cannot restore held cart', { description: res.error });
                              else setShowHeldCarts(false);
                            }} 
                            className="px-3 py-1.5 text-sm border border-blue-200 text-blue-700 bg-blue-50 rounded font-medium hover:bg-blue-100 transition whitespace-nowrap"
                          >
                            Hold current & Restore
                          </button>
                          <button 
                            onClick={() => {
                              const res = cart.restoreCart(user?.id || 'unknown', hc.id);
                              if (!res.ok) toast.error('Cannot restore held cart', { description: res.error });
                              else setShowHeldCarts(false);
                            }} 
                            className="px-3 py-1.5 text-sm bg-blue-600 text-white rounded font-medium hover:bg-blue-700 transition whitespace-nowrap shadow-sm"
                          >
                            Restore Only
                          </button>
                        </div>
                      ) : (
                        <button 
                          onClick={() => {
                            const res = cart.restoreCart(user?.id || 'unknown', hc.id);
                            if (!res.ok) toast.error('Cannot restore held cart', { description: res.error });
                            else setShowHeldCarts(false);
                          }}
                          className="px-4 py-1.5 text-sm bg-blue-600 text-white rounded font-medium hover:bg-blue-700 transition shadow-sm"
                        >
                          Restore Cart
                        </button>
                      )}
                      <button 
                        onClick={() => cart.removeHeldCart(user?.id || 'unknown', hc.id)}
                        className="p-2 text-red-500 hover:bg-red-50 rounded transition"
                        title="Discard held cart"
                      >
                        <Trash2 size={16} />
                      </button>
                    </div>
                  </div>
                ))
              )}
            </div>
          </div>
        </div>
      )}

      {/* Receipt Preview Modal */}
      {/* Transaction Status Modal */}
      {txStatus && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 backdrop-blur-sm" onMouseDown={() => setTxStatus(null)}>
          <div className="bg-white p-8 rounded-3xl shadow-2xl flex flex-col items-center max-w-sm w-full mx-4 text-center transform animate-in zoom-in duration-200" onMouseDown={e => e.stopPropagation()}>
            {txStatus.type === 'success' ? (
              <div className="w-24 h-24 bg-green-100 rounded-full flex items-center justify-center mb-6">
                <svg className="w-12 h-12 text-green-500" fill="none" stroke="currentColor" viewBox="0 0 24 24" xmlns="http://www.w3.org/2000/svg">
                  <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={3} d="M5 13l4 4L19 7" />
                </svg>
              </div>
            ) : (
              <div className="w-24 h-24 bg-red-100 rounded-full flex items-center justify-center mb-6">
                <X className="w-12 h-12 text-red-500" strokeWidth={3} />
              </div>
            )}
            <h2 className={`text-2xl font-extrabold mb-2 ${txStatus.type === 'success' ? 'text-green-600' : 'text-red-600'}`}>
              {txStatus.type === 'success' ? 'Success!' : 'Transaction Failed'}
            </h2>
            <p className="text-gray-600 text-lg mb-6">{txStatus.message}</p>
            {txStatus.type === 'error' && (
              <button onClick={() => setTxStatus(null)} className="w-full py-3 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold transition">
                Dismiss
              </button>
            )}
          </div>
        </div>
      )}

      {/* Mode Switch Review Modal */}
      {modeSwitchPreview && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex items-center justify-center z-50 p-4" onClick={() => setModeSwitchPreview(null)}>
          <div className="bg-white rounded-2xl shadow-2xl w-full max-w-md overflow-hidden border" onClick={e => e.stopPropagation()}>
            <div className="p-4 border-b bg-gray-50 flex items-center justify-between">
              <div className="flex items-center gap-2 font-bold text-gray-900">
                <ArrowRightLeft size={18} className="text-indigo-600" />
                <span>Switch to {modeSwitchPreview.targetMode === 'WHOLESALE' ? 'Wholesale' : 'Retail'} Mode?</span>
              </div>
              <button onClick={() => setModeSwitchPreview(null)} className="text-gray-400 hover:text-gray-600 p-1 rounded-full">
                <X size={18} />
              </button>
            </div>

            <div className="p-5 space-y-4 text-sm">
              <p className="text-gray-600">
                Switching modes will recalculate prices for all items currently in your cart.
              </p>

              <div className="grid grid-cols-2 gap-3 bg-gray-50 border rounded-xl p-3">
                <div>
                  <div className="text-[11px] uppercase font-semibold text-gray-500">Current Total</div>
                  <div className="font-bold text-gray-800">{settings.currency} {modeSwitchPreview.currentTotal.toLocaleString()}</div>
                </div>
                <div>
                  <div className="text-[11px] uppercase font-semibold text-indigo-600">New Total</div>
                  <div className="font-bold text-indigo-700">{settings.currency} {modeSwitchPreview.nextTotalAllCompatible.toLocaleString()}</div>
                </div>
              </div>

              {modeSwitchPreview.ineligibleItems.length > 0 && (
                <div className="bg-red-50 border border-red-200 rounded-xl p-3 space-y-1.5">
                  <div className="text-xs font-bold text-red-800">
                    {modeSwitchPreview.ineligibleItems.length} item(s) cannot be sold in {modeSwitchPreview.targetMode === 'WHOLESALE' ? 'Wholesale' : 'Retail'} mode and will be removed:
                  </div>
                  <ul className="text-xs text-red-700 list-disc pl-4 space-y-0.5">
                    {modeSwitchPreview.ineligibleItems.map(({ item, reason }) => (
                      <li key={item.id}><strong>{item.name}</strong> — {reason}</li>
                    ))}
                  </ul>
                </div>
              )}

              {modeSwitchPreview.belowMinQtyItems.length > 0 && (
                <div className="bg-amber-50 border border-amber-200 rounded-xl p-3 space-y-1.5">
                  <div className="text-xs font-bold text-amber-900">
                    Minimum wholesale quantity required after switching:
                  </div>
                  <ul className="text-xs text-amber-800 list-disc pl-4 space-y-0.5">
                    {modeSwitchPreview.belowMinQtyItems.map(({ item, minQty }) => (
                      <li key={item.id}><strong>{item.name}</strong>: currently {item.quantity}, needs at least {minQty}.</li>
                    ))}
                  </ul>
                </div>
              )}
            </div>

            <div className="p-4 border-t bg-gray-50 flex gap-3 justify-end">
              <button
                type="button"
                onClick={() => setModeSwitchPreview(null)}
                className="px-4 py-2 border rounded-xl text-sm font-semibold text-gray-700 hover:bg-gray-100 transition"
              >
                Cancel
              </button>
              <button
                type="button"
                onClick={handleConfirmModeSwitch}
                className="px-4 py-2 bg-indigo-600 hover:bg-indigo-700 text-white rounded-xl text-sm font-bold transition shadow-sm"
              >
                Confirm &amp; Recalculate
              </button>
            </div>
          </div>
        </div>
      )}

      {receiptData && (
        <ReceiptPreviewModal
          {...receiptData}
          onClose={() => setReceiptData(null)}
          onNewSale={handleNewSale}
        />
      )}
    </div>
  )
}

