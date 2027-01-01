import { useState, useEffect, useRef, useCallback } from 'react';
import { useSearchParams, useNavigate } from 'react-router-dom';
import { Plus, Search, Edit2, Trash2, X, Package, AlertTriangle, ScanLine, RefreshCw, Printer } from 'lucide-react';
import { toast } from 'sonner';
import { useSettingsStore } from '../store/settingsStore';
import { useProductStore, type Product } from '../store/cartStore';
import { useStationeryStore } from '../store/stationeryStore';
import { hasFeature } from '../lib/entitlements';
import {
  getMinWholesaleQty,
  getProductValuationUnitPrice,
  isProductRetailAvailable,
  isProductWholesaleAvailable,
} from '../utils/wholesaleUtils';
import BarcodeScanner from '../components/BarcodeScanner';
import StationeryServices from './StationeryServices';

const UNITS = ['pcs', 'box', 'ream', 'roll', 'pack', 'sheet'];
const SHEETS_PER_REAM = 500;

const emptyForm: Omit<Product, 'id'> = {
  name: '', sku: '', category: 'Accessories', costPrice: 0, sellingPrice: 0,
  retailAvailable: true, wholesaleAvailable: false, wholesalePrice: null, minWholesaleQty: null,
  stock: 0, reorderLevel: 5, isService: false, isEquipment: false, unit: 'pcs',
};

export default function Inventory() {
  const { products, isLoading: productsLoading, addProduct, updateProduct, deleteProduct, loadProducts } = useProductStore();
  const { services: stationeryServices, loadStationeryServices } = useStationeryStore();
  const settings = useSettingsStore();
  const servicesEnabled = settings.servicesEnabled !== false;
  const stationeryEnabled = servicesEnabled && settings.stationeryServicesEnabled !== false && hasFeature('stationeryEnabled');

  useEffect(() => {
    loadProducts();
    if (stationeryEnabled) {
      loadStationeryServices();
    }
  }, [stationeryEnabled]);
  const [searchParams] = useSearchParams();
  const navigate = useNavigate();
  const [search, setSearch] = useState(searchParams.get('search') || '');
  const [highlightId, setHighlightId] = useState<string | null>(null);
  const rowRefs = useRef<Record<string, HTMLTableRowElement | null>>({});
  const autoClearRef = useRef<ReturnType<typeof setTimeout> | null>(null);

  // Sync ?search= param into the search field
  useEffect(() => {
    const query = searchParams.get('search');
    if (query !== null) setSearch(query);
  }, [searchParams]);

  // Handle ?highlight=<id> — scroll to, pulse-highlight, then clear
  useEffect(() => {
    const id = searchParams.get('highlight');
    if (!id) return;
    setHighlightId(id);
    // Give the table time to render before scrolling
    const scrollTimer = setTimeout(() => {
      const row = rowRefs.current[id];
      if (row) {
        row.scrollIntoView({ behavior: 'smooth', block: 'center' });
      }
    }, 300);
    // Remove highlight and clean up URL param after 3 s
    const clearTimer = setTimeout(() => {
      setHighlightId(null);
      navigate('/inventory', { replace: true });
    }, 3500);
    return () => { clearTimeout(scrollTimer); clearTimeout(clearTimer); };
  }, [searchParams]);

  // Auto-clear the search field 30 seconds after the user stops typing
  const handleSearchChange = useCallback((e: React.ChangeEvent<HTMLInputElement>) => {
    const val = e.target.value;
    setSearch(val);
    if (autoClearRef.current) clearTimeout(autoClearRef.current);
    if (val.trim()) {
      autoClearRef.current = setTimeout(() => {
        setSearch('');
      }, 30000);
    }
  }, [autoClearRef]);

  const [catFilter, setCatFilter] = useState('All');
  const [activeTab, setActiveTab] = useState<'All' | 'Products' | 'Services' | 'Equipment' | 'Stationery Services'>(() => {
    return searchParams.get('tab') === 'stationery' ? 'Stationery Services' : 'All';
  });

  useEffect(() => {
    if (!servicesEnabled && (activeTab === 'Services' || activeTab === 'Stationery Services')) {
      setActiveTab('All');
    } else if (!stationeryEnabled && activeTab === 'Stationery Services') {
      setActiveTab('All');
    } else if (stationeryEnabled && searchParams.get('tab') === 'stationery') {
      setActiveTab('Stationery Services');
    }
  }, [servicesEnabled, stationeryEnabled, searchParams, activeTab]);
  const [showModal, setShowModal] = useState(false);
  const [showScanner, setShowScanner] = useState(false);
  const [editId, setEditId] = useState<string | null>(null);
  const [form, setForm] = useState<Omit<Product, 'id'>>(emptyForm);
  const [confirmDelete, setConfirmDelete] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);
  const [reamRestockProduct, setReamRestockProduct] = useState<Product | null>(null);
  const [reamQty, setReamQty] = useState('');

  const CATEGORIES = Array.from(new Set([
    'Accessories',
    'Electronics & Accessories',
    ...(stationeryEnabled ? ['Stationery Items', 'Stationery Service'] : []),
    ...(servicesEnabled ? ['Services'] : []),
    'Software Sales',
    ...products
      .filter(p => servicesEnabled || !p.isService)
      .map(p => (stationeryEnabled && p.category === 'Stationery') ? 'Stationery Items' : p.category)
  ])).filter(c => c && c !== 'General' && c !== 'Other' && c !== 'Smartphones');

  const filtered = products.filter(p => {
    if (!servicesEnabled && p.isService && !p.isEquipment) return false;
    const q = search.toLowerCase();
    const matchSearch = (p.name || '').toLowerCase().includes(q) || (p.sku || '').toLowerCase().includes(q);
    const matchCat = catFilter === 'All' || p.category === catFilter;
    const matchTab =
      activeTab === 'All' ||
      (activeTab === 'Equipment' && p.isEquipment) ||
      (activeTab === 'Services' && p.isService && !p.isEquipment) ||
      (activeTab === 'Products' && !p.isService && !p.isEquipment);
    return matchSearch && matchCat && matchTab;
  });

  const equipmentList = products.filter(p => p.isEquipment);
  const totalEquipmentCost = equipmentList.reduce((sum, p) => sum + (p.costPrice || 0), 0);

  const lowStockCount = products.filter(p => !p.isService && !p.isEquipment && p.stock <= p.reorderLevel).length;

  // Resale Inventory Valuation (Excludes Services & Equipment)
  const resaleProducts = products.filter(p => !p.isService && !p.isEquipment && p.stock > 0);
  const totalInventoryCost = resaleProducts.reduce((sum, p) => sum + (p.stock * p.costPrice), 0);
  const expectedRevenue = resaleProducts.reduce((sum, p) => sum + (p.stock * getProductValuationUnitPrice(p)), 0);
  const expectedProfit = expectedRevenue - totalInventoryCost;

  const openAdd = () => { setForm(emptyForm); setEditId(null); setShowModal(true); };
  const addSoftwarePackages = async () => {
    const packages = [
      { name: 'MsikaFlo Basic - Monthly', sku: 'SW-BASIC-MONTHLY', sellingPrice: 10000 },
      { name: 'MsikaFlo Professional - Monthly', sku: 'SW-PRO-MONTHLY', sellingPrice: 20000 },
      { name: 'MsikaFlo Enterprise - Monthly', sku: 'SW-ENTERPRISE-MONTHLY', sellingPrice: 40000 },
      { name: 'MsikaFlo Basic - Annual', sku: 'SW-BASIC-ANNUAL', sellingPrice: 100000 },
      { name: 'MsikaFlo Professional - Annual', sku: 'SW-PRO-ANNUAL', sellingPrice: 200000 },
      { name: 'MsikaFlo Enterprise - Annual', sku: 'SW-ENTERPRISE-ANNUAL', sellingPrice: 400000 },
    ];
    const existingSkus = new Set(products.map(p => p.sku.trim().toLowerCase()));
    const existingNames = new Set(products.map(p => p.name.trim().toLowerCase()));
    const missing = packages.filter(p =>
      !existingSkus.has(p.sku.toLowerCase()) && !existingNames.has(p.name.toLowerCase())
    );
    if (missing.length === 0) {
      toast.info('Software packages already exist', { description: 'No duplicate package records were created.' });
      return;
    }
    setIsSubmitting(true);
    let added = 0;
    try {
      for (const item of missing) {
        await addProduct({
          id: `software_${item.sku.toLowerCase()}`,
          name: item.name,
          sku: item.sku,
          category: 'Software Sales',
          costPrice: 0,
          sellingPrice: item.sellingPrice,
          retailAvailable: true,
          wholesaleAvailable: false,
          wholesalePrice: null,
          minWholesaleQty: null,
          stock: 0,
          reorderLevel: 0,
          isService: true,
          isEquipment: false,
          unit: 'subscription',
        });
        added += 1;
      }
      toast.success('Software packages added', {
        description: `${added} package option(s) are now available in POS under Software Sales.`,
      });
    } catch (error: any) {
      toast.error('Could not add all software packages', {
        description: `${added} added. ${error?.message || 'Please check the inventory and try again.'}`,
      });
    } finally {
      setIsSubmitting(false);
    }
  };
  const openEdit = (p: Product) => {
    const { id, ...rest } = p;
    setForm({
      ...rest,
      retailAvailable: p.retailAvailable !== false,
      wholesaleAvailable: p.wholesaleAvailable === true,
      wholesalePrice: p.wholesalePrice ?? null,
      minWholesaleQty: p.minWholesaleQty ?? null,
    });
    setEditId(id);
    setShowModal(true);
  };

  const handleSave = async () => {
    if (!form.name.trim() || !form.sku.trim()) return;

    const isServiceOrEquip = !!form.isService || !!form.isEquipment;
    const retailAvailable = form.isEquipment ? false : (form.isService ? true : form.retailAvailable !== false);
    const wholesaleAvailable = !isServiceOrEquip && form.wholesaleAvailable === true;

    const parsedCost = Number(form.costPrice) || 0;
    const parsedRetail = Number(form.sellingPrice) || 0;
    const rawWsPrice = (form.wholesalePrice as any) === '' || form.wholesalePrice === null || form.wholesalePrice === undefined
      ? null
      : Number(form.wholesalePrice);
    const rawMinWsQty = (form.minWholesaleQty as any) === '' || form.minWholesaleQty === null || form.minWholesaleQty === undefined
      ? null
      : Number(form.minWholesaleQty);

    if (parsedCost < 0) {
      toast.error('Invalid cost price', { description: 'Cost price cannot be negative.' });
      return;
    }

    if (!form.isEquipment) {
      if (!retailAvailable && !wholesaleAvailable) {
        toast.error('Select at least one selling mode', {
          description: 'Enable Retail pricing, Wholesale pricing, or both for this product.',
        });
        return;
      }
      if (retailAvailable && (Number.isNaN(parsedRetail) || parsedRetail < 0)) {
        toast.error('Invalid retail price', { description: 'Retail selling price cannot be negative.' });
        return;
      }
      if (wholesaleAvailable) {
        if (rawWsPrice === null || !Number.isFinite(rawWsPrice) || rawWsPrice < 0) {
          toast.error('Wholesale price required', {
            description: 'Enter a valid non-negative wholesale selling price or disable wholesale for this product.',
          });
          return;
        }
        if (rawMinWsQty !== null && (!Number.isFinite(rawMinWsQty) || rawMinWsQty < 1)) {
          toast.error('Invalid minimum wholesale quantity', {
            description: 'Minimum wholesale quantity must be at least 1 (or leave blank for no minimum).',
          });
          return;
        }
      }
    }

    // Ensure equipment doesn't save a reorder level
    const submitForm: Omit<Product, 'id'> = { 
      ...form,
      name: form.name.trim(),
      sku: form.sku.trim(),
      costPrice: parsedCost,
      sellingPrice: retailAvailable ? parsedRetail : 0,
      retailAvailable,
      wholesaleAvailable,
      wholesalePrice: wholesaleAvailable ? rawWsPrice : (typeof rawWsPrice === 'number' && Number.isFinite(rawWsPrice) ? rawWsPrice : null),
      minWholesaleQty: wholesaleAvailable && rawMinWsQty !== null && rawMinWsQty > 1 ? Math.floor(rawMinWsQty) : null,
      stock: Number(form.stock) || 0,
      reorderLevel: Number(form.reorderLevel) || 0
    };
    if (submitForm.isEquipment) {
      submitForm.reorderLevel = 0;
    }

    const trimmedName = submitForm.name.toLowerCase();
    const trimmedSku = submitForm.sku.toLowerCase();

    // Check duplicate by name (case-insensitive)
    const duplicateByName = products.find(
      p => (!editId || p.id !== editId) && p.name.trim().toLowerCase() === trimmedName
    );
    if (duplicateByName) {
      const typeLabel = duplicateByName.isEquipment ? 'Equipment' : duplicateByName.isService ? 'Service' : 'Product';
      toast.error(`${typeLabel} already exists`, {
        description: `An item named "${duplicateByName.name}" already exists in the inventory. Redundant entries cannot be saved.`,
      });
      return;
    }

    // Check duplicate by SKU (case-insensitive)
    if (trimmedSku) {
      const duplicateBySku = products.find(
        p => (!editId || p.id !== editId) && p.sku.trim().toLowerCase() === trimmedSku
      );
      if (duplicateBySku) {
        toast.error('SKU / Code already exists', {
          description: `SKU "${submitForm.sku}" is already assigned to "${duplicateBySku.name}". Duplicate SKUs are not allowed.`,
        });
        return;
      }
    }

    setIsSubmitting(true);

    const executeSave = async () => {
      try {
        if (editId) {
          await updateProduct({ ...submitForm, id: editId });
          toast.success('Product updated successfully');
        } else {
          await addProduct({ ...submitForm, id: Date.now().toString() });
          toast.success('Product added successfully');
        }
        setShowModal(false);
      } catch (err: any) {
        if (err.message === 'OFFLINE_QUEUED') {
          toast.warning('Offline', { description: 'Product saved locally and will sync when online.' });
          setShowModal(false);
        } else {
          toast.error('Failed to save product', { description: err.message });
        }
      } finally {
        setIsSubmitting(false);
      }
    };

    // Warn if selling below cost (retail or wholesale) — let admin confirm without blocking
    const retailLoss =
      !submitForm.isService &&
      !submitForm.isEquipment &&
      submitForm.retailAvailable !== false &&
      submitForm.sellingPrice > 0 &&
      submitForm.sellingPrice < submitForm.costPrice;
    const wholesaleLoss =
      !submitForm.isService &&
      !submitForm.isEquipment &&
      submitForm.wholesaleAvailable === true &&
      typeof submitForm.wholesalePrice === 'number' &&
      submitForm.wholesalePrice > 0 &&
      submitForm.wholesalePrice < submitForm.costPrice;

    if (retailLoss || wholesaleLoss) {
      const lossDetails = [
        retailLoss ? `Retail (${submitForm.sellingPrice.toLocaleString()})` : '',
        wholesaleLoss ? `Wholesale (${Number(submitForm.wholesalePrice).toLocaleString()})` : '',
      ].filter(Boolean).join(' & ');
      setIsSubmitting(false);
      toast.warning('Selling at a loss', {
        description: `${lossDetails} below cost (${submitForm.costPrice.toLocaleString()}). Continue?`,
        duration: 10000,
        action: {
          label: 'Yes, Save',
          onClick: () => {
            setIsSubmitting(true);
            executeSave();
          }
        },
        cancel: {
          label: 'Cancel',
          onClick: () => {}
        }
      });
      return;
    }

    executeSave();
  };

  const handleReamRestock = async () => {
    if (!reamRestockProduct || !reamQty || Number(reamQty) <= 0) return;
    const sheetsToAdd = Math.round(Number(reamQty) * SHEETS_PER_REAM);
    setIsSubmitting(true);
    try {
      await updateProduct({ ...reamRestockProduct, stock: reamRestockProduct.stock + sheetsToAdd });
      toast.success(`Added ${sheetsToAdd.toLocaleString()} sheets (${reamQty} ream${Number(reamQty) > 1 ? 's' : ''}) to ${reamRestockProduct.name}`);
      setReamRestockProduct(null);
      setReamQty('');
    } catch (err: any) {
      toast.error('Restock failed', { description: err.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleDelete = async (id: string) => {
    try {
      await deleteProduct(id);
      toast.success('Product deleted');
    } catch (err: any) {
      if (err.message === 'OFFLINE_QUEUED') {
        toast.warning('Offline', { description: 'Delete queued and will sync when online.' });
      } else {
        toast.error('Failed to delete product', { description: err.message });
      }
    }
    setConfirmDelete(null);
  };

  const handleFormChange = (e: React.ChangeEvent<HTMLInputElement | HTMLSelectElement>) => {
    const { name, value, type } = e.target;
    setForm(prev => ({
      ...prev,
      [name]: type === 'checkbox' ? (e.target as HTMLInputElement).checked
        : ['costPrice', 'sellingPrice', 'stock', 'reorderLevel', 'wholesalePrice'].includes(name)
          ? (value === '' ? '' : (parseFloat(value) || 0))
        : name === 'minWholesaleQty'
          ? (value === '' ? null : (Math.max(1, parseInt(value, 10) || 1)))
        : value
    }));
  };

  const handleFormKeyDown = (e: React.KeyboardEvent<HTMLFormElement>) => {
    if (e.key === 'Enter' && e.target instanceof HTMLElement && (e.target.tagName === 'INPUT' || e.target.tagName === 'SELECT')) {
      const formElement = e.currentTarget;
      // Get all visible, focusable text/number inputs and selects in DOM order
      const inputs = Array.from(
        formElement.querySelectorAll<HTMLInputElement | HTMLSelectElement>(
          'input:not([type="checkbox"]):not([type="button"]):not([type="submit"]):not([type="hidden"]):not([disabled]), select:not([disabled])'
        )
      ).filter(el => el.offsetParent !== null);

      const currentIndex = inputs.indexOf(e.target as any);

      if (currentIndex === inputs.length - 1) {
        // Last input field reached -> trigger save!
        e.preventDefault();
        handleSave();
      } else if (currentIndex !== -1) {
        // Move to the next input field
        e.preventDefault();
        inputs[currentIndex + 1]?.focus();
      }
    }
  };

  const generateSKU = () => {
    const rawPrefix = form.name ? form.name.substring(0, 3).toUpperCase().replace(/[^A-Z0-9]/g, '') : '';
    const prefix = rawPrefix.length > 0 ? rawPrefix : 'SKU';
    let generatedSku = '';
    let exists = true;
    let attempts = 0;
    while (exists && attempts < 100) {
      const randomNum = Math.floor(10000 + Math.random() * 90000);
      generatedSku = `${prefix}-${randomNum}`;
      exists = products.some(p => (!editId || p.id !== editId) && p.sku?.trim().toLowerCase() === generatedSku.toLowerCase());
      attempts++;
    }
    setForm(prev => ({ ...prev, sku: generatedSku }));
  };

  return (
    <div className="min-h-screen p-1.5 sm:p-3 md:p-6 pb-24">
      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-start gap-3 mb-4 sm:mb-6">
        <div>
          <h1 className="text-xl md:text-3xl font-bold text-primary flex items-center gap-2">
            <Package size={26} className="sm:w-7 sm:h-7" /> Inventory Management
          </h1>
          <p className="text-gray-500 mt-0.5 sm:mt-1 text-xs sm:text-sm">{products.length} products · {products.filter(p => !p.isService).reduce((s, p) => s + p.stock, 0)} units in stock</p>
        </div>
        <div className="flex flex-wrap gap-2">
          {lowStockCount > 0 && (
            <div className="flex items-center gap-1.5 bg-amber-50 border border-amber-200 text-amber-700 px-2.5 py-1.5 rounded-lg text-xs sm:text-sm font-medium">
              <AlertTriangle size={15} />
              {lowStockCount} low stock
            </div>
          )}
          {stationeryEnabled && (
            <button
              type="button"
              onClick={() => setActiveTab('Stationery Services')}
              className={`px-3.5 py-2 rounded-lg font-medium flex items-center gap-1.5 transition shadow-sm text-xs sm:text-sm cursor-pointer border ${
                activeTab === 'Stationery Services'
                  ? 'bg-blue-600 text-white border-blue-600'
                  : 'bg-blue-50 text-blue-700 border-blue-200 hover:bg-blue-100'
              }`}
            >
              <Printer size={16} /> Stationery Services
              {stationeryServices.length > 0 && (
                <span className={`text-[11px] font-bold px-1.5 py-0.2 rounded-full ${
                  activeTab === 'Stationery Services' ? 'bg-white/20 text-white' : 'bg-blue-200 text-blue-800'
                }`}>
                  {stationeryServices.length}
                </span>
              )}
            </button>
          )}
          <button type="button" onClick={addSoftwarePackages} disabled={isSubmitting} className="bg-purple-600 text-white px-3.5 py-2 rounded-lg font-medium hover:bg-purple-700 disabled:opacity-60 flex items-center gap-1.5 transition shadow-sm text-xs sm:text-sm">
            <Plus size={18} /> {isSubmitting ? 'Adding Packages...' : 'Add Software Packages'}
          </button>
          <button onClick={openAdd} className="bg-primary text-white px-3.5 py-2 rounded-lg font-medium hover:bg-blue-700 flex items-center gap-1.5 transition shadow-sm sm:shadow-md text-xs sm:text-sm">
            <Plus size={18} /> Add Product / Equipment
          </button>
        </div>
      </div>

      {/* Inventory Valuation Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 sm:gap-4 mb-4 sm:mb-6">
        <div className="bg-white p-3 sm:p-4 rounded-xl border shadow-xs sm:shadow-sm flex flex-col justify-between">
          <div className="text-[11px] sm:text-xs font-semibold text-gray-500 uppercase tracking-wider">Total Inventory Cost</div>
          <div className="text-xl sm:text-2xl font-black text-gray-800 mt-1">
            {settings.currency} {totalInventoryCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-gray-400 mt-1">Current capital invested in stock</div>
        </div>

        <div className="bg-white p-4 rounded-xl border shadow-sm flex flex-col justify-between">
          <div className="text-xs font-semibold text-blue-600 uppercase tracking-wider">Expected Revenue</div>
          <div className="text-2xl font-black text-blue-700 mt-1">
            {settings.currency} {expectedRevenue.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-gray-400 mt-1">Value if all current stock is sold</div>
        </div>

        <div className="bg-white p-4 rounded-xl border shadow-sm flex flex-col justify-between">
          <div className="text-xs font-semibold text-emerald-600 uppercase tracking-wider">Expected Profit</div>
          <div className={`text-2xl font-black mt-1 ${expectedProfit >= 0 ? 'text-emerald-600' : 'text-red-600'}`}>
            {settings.currency} {expectedProfit.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}
          </div>
          <div className="text-[11px] text-gray-400 mt-1">Potential gross margin from stock</div>
        </div>
      </div>

      {/* Tabs */}
      <div className="flex gap-2 mb-4 border-b overflow-x-auto">
        {([
          'All',
          'Products',
          ...(servicesEnabled ? ['Services' as const] : []),
          'Equipment',
          ...(stationeryEnabled ? ['Stationery Services' as const] : []),
        ] as const).map(tab => (
          <button
            key={tab}
            onClick={() => setActiveTab(tab)}
            className={`px-4 py-2 text-sm font-semibold border-b-2 transition whitespace-nowrap flex items-center gap-1.5 cursor-pointer ${
              activeTab === tab
                ? tab === 'Equipment'
                  ? 'border-amber-500 text-amber-700'
                  : tab === 'Stationery Services'
                    ? 'border-blue-600 text-blue-700'
                    : 'border-primary text-primary'
                : 'border-transparent text-gray-500 hover:text-gray-700'
            }`}
          >
            {tab === 'Stationery Services' && <Printer size={15} />}
            {tab}
            {tab === 'Equipment' && equipmentList.length > 0 && (
              <span className="ml-1 bg-amber-100 text-amber-700 text-xs font-bold px-1.5 py-0.5 rounded-full">{equipmentList.length}</span>
            )}
            {tab === 'Stationery Services' && stationeryServices.length > 0 && (
              <span className="ml-1 bg-blue-100 text-blue-700 text-xs font-bold px-1.5 py-0.5 rounded-full">{stationeryServices.length}</span>
            )}
          </button>
        ))}
      </div>

      {activeTab === 'Stationery Services' && stationeryEnabled ? (
        <StationeryServices embedded />
      ) : (
        <>

      {/* Equipment Summary (shown when Equipment tab is active) */}
      {activeTab === 'Equipment' && (
        <div className="bg-amber-50 border border-amber-200 rounded-xl p-4 mb-4 flex items-center gap-4">
          <div className="w-10 h-10 bg-amber-100 rounded-full flex items-center justify-center flex-shrink-0">
            <Package size={20} className="text-amber-600" />
          </div>
          <div>
            <div className="font-bold text-amber-900 text-sm">{equipmentList.length} Business Asset{equipmentList.length !== 1 ? 's' : ''} registered</div>
            <div className="text-xs text-amber-700 mt-0.5">Total acquisition cost: <span className="font-bold">{settings.currency} {totalEquipmentCost.toLocaleString(undefined, { minimumFractionDigits: 2, maximumFractionDigits: 2 })}</span> — Excluded from resale inventory valuation</div>
          </div>
        </div>
      )}

      {/* Category Filters (only when not in Equipment tab) */}
      {activeTab !== 'Equipment' && (
        <div className="flex gap-4 mb-4 flex-wrap">
          <div className="relative flex-1 min-w-[200px]">
            <Search className="absolute left-3 top-2.5 text-gray-400" size={18} />
            <input type="text" placeholder="Search by name or SKU..." className="w-full pl-10 pr-4 py-2 border rounded-md focus:ring-2 focus:ring-primary outline-none" value={search} onChange={handleSearchChange} />
          </div>
          <div className="flex gap-2 flex-wrap">
            {['All', ...CATEGORIES].map(c => (
              <button key={c} onClick={() => setCatFilter(c)} className={`px-3 py-1.5 rounded-lg text-sm font-medium transition ${catFilter === c ? 'bg-primary text-white' : 'bg-gray-100 text-gray-700 hover:bg-gray-200'}`}>
                {c}
              </button>
            ))}
          </div>
        </div>
      )}
      {activeTab === 'Equipment' && (
        <div className="relative mb-4">
          <Search className="absolute left-3 top-2.5 text-gray-400" size={18} />
          <input type="text" placeholder="Search equipment..." className="w-full pl-10 pr-4 py-2 border rounded-md focus:ring-2 focus:ring-amber-400 outline-none" value={search} onChange={handleSearchChange} />
        </div>
      )}

      {/* Table */}
      <div className="bg-white rounded-lg shadow border overflow-hidden">
        <div className="overflow-x-auto">
          <table className="w-full text-left min-w-[1000px]">
            <thead>
              <tr className="bg-gray-50 border-b">
                <th className="p-4 font-semibold text-gray-600">Product</th>
                <th className="p-4 font-semibold text-gray-600">SKU</th>
                <th className="p-4 font-semibold text-gray-600">Category</th>
                <th className="p-4 font-semibold text-gray-600 text-right">Cost ({settings.currency})</th>
                <th className="p-4 font-semibold text-gray-600 text-right">Price ({settings.currency})</th>
                <th className="p-4 font-semibold text-gray-600 text-right">Profit ({settings.currency})</th>
                <th className="p-4 font-semibold text-gray-600 text-center">Stock</th>
                <th className="p-4 font-semibold text-gray-600 text-center">Type</th>
                <th className="p-4 font-semibold text-gray-600 text-right">Actions</th>
              </tr>
            </thead>
            <tbody>
              {productsLoading ? (
                Array.from({ length: 6 }).map((_, i) => (
                  <tr key={i}>
                    {Array.from({ length: 9 }).map((_, j) => (
                      <td key={j} className="p-4">
                        <div className="h-4 bg-gray-200 rounded animate-pulse w-full"></div>
                      </td>
                    ))}
                  </tr>
                ))
              ) : filtered.length === 0 ? (
                <tr><td colSpan={9} className="p-12 text-center text-gray-400">No products found.</td></tr>
              ) : filtered.map(p => (
                <tr
                  key={p.id}
                  ref={el => { rowRefs.current[p.id] = el; }}
                  className={`border-b hover:bg-gray-50 transition ${
                    highlightId === p.id
                      ? 'ring-2 ring-inset ring-amber-400 bg-amber-50 animate-pulse'
                      : ''
                  }`}
                >
                  <td className="p-4 font-medium">{p.name}</td>
                  <td className="p-4 text-gray-500 font-mono text-sm">{p.sku}</td>
                  <td className="p-4 text-gray-600">{p.category}</td>
                  <td className="p-4 text-right text-gray-600">{p.costPrice.toLocaleString()}</td>
                  <td className="p-4 text-right font-semibold text-primary">
                    {p.isEquipment ? (
                      <span className="text-gray-400 text-sm">—</span>
                    ) : (
                      <div className="flex flex-col items-end gap-1">
                        {isProductRetailAvailable(p) ? (
                          <span>{p.sellingPrice.toLocaleString()}</span>
                        ) : (
                          <span className="text-[11px] font-medium text-gray-400">No Retail</span>
                        )}
                        {isProductWholesaleAvailable(p) && (
                          <span className="inline-flex items-center gap-1 px-2 py-0.5 rounded-full text-[11px] font-semibold bg-indigo-50 text-indigo-700 border border-indigo-200">
                            WS: {Number(p.wholesalePrice).toLocaleString()}
                            {getMinWholesaleQty(p) > 1 ? ` (Min ${getMinWholesaleQty(p)})` : ''}
                          </span>
                        )}
                      </div>
                    )}
                  </td>
                  <td className="p-4 text-right font-semibold">
                    {p.isEquipment ? <span className="text-gray-400 text-sm">—</span> : (() => {
                      const refPrice = isProductRetailAvailable(p) ? p.sellingPrice : Number(p.wholesalePrice || 0);
                      const profit = refPrice - p.costPrice;
                      const wsProfit = isProductWholesaleAvailable(p) ? Number(p.wholesalePrice || 0) - p.costPrice : null;
                      return (
                        <div className="flex flex-col items-end gap-0.5">
                          {(isProductRetailAvailable(p) || wsProfit === null) && (
                            <span className={profit > 0 ? 'text-green-600' : profit < 0 ? 'text-red-600' : 'text-gray-400'}>
                              {profit > 0 ? `+${profit.toLocaleString()}` : profit.toLocaleString()}
                            </span>
                          )}
                          {wsProfit !== null && (
                            <span className={`text-[11px] ${wsProfit > 0 ? 'text-indigo-600' : wsProfit < 0 ? 'text-red-500' : 'text-gray-400'}`}>
                              WS: {wsProfit > 0 ? `+${wsProfit.toLocaleString()}` : wsProfit.toLocaleString()}
                            </span>
                          )}
                        </div>
                      );
                    })()}
                  </td>
                  <td className="p-4 text-center">
                    {p.isService ? (
                      <span className="text-gray-400 text-sm">—</span>
                    ) : (
                      <span className={`px-2 py-0.5 rounded-full text-sm font-semibold ${(!p.isEquipment && p.stock <= p.reorderLevel) ? 'bg-red-100 text-red-700' : 'bg-green-100 text-green-700'}`}>
                        {p.isEquipment ? `Asset: ${p.stock}` : `${p.stock} ${p.unit || ''}`}
                      </span>
                    )}
                  </td>
                  <td className="p-4 text-center">
                    <span className={`px-2 py-0.5 rounded-full text-xs font-medium ${
                      p.isEquipment ? 'bg-amber-100 text-amber-800' : p.isService ? 'bg-purple-100 text-purple-700' : 'bg-blue-100 text-blue-700'
                    }`}>
                      {p.isEquipment ? 'Equipment' : p.isService ? 'Service' : 'Product'}
                    </span>
                  </td>
                  <td className="p-4 text-right">
                    <div className="flex gap-2 justify-end">
                      {!p.isService && p.unit === 'ream' && (
                        <button
                          onClick={() => { setReamRestockProduct(p); setReamQty(''); }}
                          className="p-2 text-green-600 hover:bg-green-50 rounded-lg transition text-xs font-semibold flex items-center gap-1"
                          title="Restock in Reams"
                        >
                          <RefreshCw size={14} /> Restock
                        </button>
                      )}
                      <button onClick={() => openEdit(p)} className="p-2 text-blue-600 hover:bg-blue-50 rounded-lg transition" title="Edit"><Edit2 size={16} /></button>
                      <button onClick={() => setConfirmDelete(p.id)} className="p-2 text-red-500 hover:bg-red-50 rounded-lg transition" title="Delete"><Trash2 size={16} /></button>
                    </div>
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>
        </>
      )}

      {/* Add/Edit Modal */}
      {showModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowModal(false)}>
          <form className="bg-white rounded-xl shadow-2xl w-full max-w-lg max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()} onSubmit={e => { e.preventDefault(); handleSave(); }} onKeyDown={handleFormKeyDown}>
            <div className="flex justify-between items-center p-6 border-b">
              <h2 className="text-xl font-bold text-gray-800">{editId ? 'Edit Product' : 'Add New Product'}</h2>
              <button onClick={() => setShowModal(false)} className="text-gray-400 hover:bg-gray-100 p-1.5 rounded-full"><X size={20} /></button>
            </div>
            <div className="p-6 space-y-4">
              {/* Name */}
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Product / Service Name *</label>
                <input name="name" value={form.name} onChange={handleFormChange} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" placeholder="e.g. Samsung S23 FE" />
              </div>
              {/* SKU & Unit */}
              <div className="grid grid-cols-2 gap-4">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">SKU / Code *</label>
                  <div className="flex relative">
                    <input name="sku" value={form.sku} onChange={handleFormChange} className="w-full pl-3 pr-16 py-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none font-mono" placeholder="e.g. PH-S23FE" />
                    <div className="absolute right-1 top-1.5 flex gap-1">
                      <button type="button" onClick={generateSKU} className="p-1.5 text-gray-400 hover:text-primary hover:bg-blue-50 rounded" title="Generate SKU">
                        <RefreshCw size={16} />
                      </button>
                      {!form.isService && (
                        <button type="button" onClick={() => setShowScanner(true)} className="p-1.5 text-gray-400 hover:text-primary hover:bg-blue-50 rounded" title="Scan Barcode">
                          <ScanLine size={16} />
                        </button>
                      )}
                    </div>
                  </div>
                </div>
                {!form.isService && (
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Unit</label>
                    <select name="unit" value={form.unit} onChange={handleFormChange} className="w-full p-2.5 border rounded-lg">
                      {UNITS.map(u => <option key={u} value={u}>{u}</option>)}
                    </select>
                  </div>
                )}
              </div>
              {/* Category — hidden for equipment */}
              {!form.isEquipment && (
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Category</label>
                {!CATEGORIES.includes(form.category) && form.category !== '' ? (
                  <div className="flex gap-2">
                    <input 
                      name="category" 
                      value={form.category} 
                      onChange={handleFormChange} 
                      className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" 
                      placeholder="Type custom category name..."
                    />
                    <button type="button" onClick={() => handleFormChange({ target: { name: 'category', value: CATEGORIES[0] } } as any)} className="px-3 border rounded-lg text-gray-500 hover:bg-gray-100">
                      Cancel
                    </button>
                  </div>
                ) : (
                  <select 
                    name="category" 
                    value={form.category} 
                    onChange={(e) => {
                      if (e.target.value === '__CUSTOM__') {
                        handleFormChange({ target: { name: 'category', value: 'New Category' } } as any);
                      } else {
                        handleFormChange(e);
                      }
                    }} 
                    className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none"
                  >
                    {CATEGORIES.map(c => <option key={c} value={c}>{c}</option>)}
                    <option value="__CUSTOM__">+ Add Custom Category...</option>
                  </select>
                )}
              </div>
              )}
              {/* Prices — Equipment only shows purchase/acquisition cost */}
              {form.isEquipment ? (
                <div className="bg-amber-50 border border-amber-200 rounded-lg p-4 space-y-3">
                  <div className="text-xs font-semibold text-amber-800 uppercase tracking-wider">Equipment / Asset Details</div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Purchase / Acquisition Cost ({settings.currency})</label>
                    <input name="costPrice" type="number" value={form.costPrice} onChange={handleFormChange} onFocus={(e) => e.target.select()} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-amber-400 outline-none" min={0} />
                    <p className="text-xs text-amber-700 mt-1">This is the amount paid to acquire the equipment. It is <strong>not</strong> added to resale inventory or expected profit.</p>
                  </div>
                </div>
              ) : form.isService ? (
                <div className="space-y-2">
                  <div className="grid grid-cols-2 gap-4">
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Cost Price ({settings.currency})</label>
                      <input name="costPrice" type="number" value={form.costPrice} onChange={handleFormChange} onFocus={(e) => e.target.select()} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" min={0} />
                    </div>
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Retail Selling Price ({settings.currency}) *</label>
                      <input name="sellingPrice" type="number" value={form.sellingPrice} onChange={handleFormChange} onFocus={(e) => e.target.select()} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" min={0} />
                    </div>
                  </div>
                  <p className="text-xs text-purple-700">Services are offered for Retail sales only.</p>
                </div>
              ) : (
                <div className="space-y-3">
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">Cost Price ({settings.currency})</label>
                    <input name="costPrice" type="number" value={form.costPrice} onChange={handleFormChange} onFocus={(e) => e.target.select()} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" min={0} />
                  </div>

                  {/* Retail Pricing */}
                  <div className="p-3 rounded-lg border bg-gray-50/70 space-y-2">
                    <div className="flex items-center justify-between">
                      <label htmlFor="retailAvailable" className="text-sm font-semibold text-gray-800 cursor-pointer">
                        Offer on Retail
                      </label>
                      <input
                        id="retailAvailable"
                        type="checkbox"
                        checked={form.retailAvailable !== false}
                        onChange={e => setForm(prev => ({ ...prev, retailAvailable: e.target.checked }))}
                        className="w-4 h-4 accent-blue-600"
                      />
                    </div>
                    {form.retailAvailable !== false && (
                      <div>
                        <label className="block text-xs font-semibold text-gray-600 mb-1">Retail Selling Price ({settings.currency}) *</label>
                        <input name="sellingPrice" type="number" value={form.sellingPrice} onChange={handleFormChange} onFocus={(e) => e.target.select()} className="w-full p-2.5 border rounded-lg bg-white focus:ring-2 focus:ring-primary outline-none" min={0} />
                      </div>
                    )}
                  </div>

                  {/* Wholesale Pricing (shown when enabled in Settings OR already configured on product) */}
                  {(settings.wholesaleEnabled === true || form.wholesaleAvailable === true) && (
                    <div className="p-3 rounded-lg border border-indigo-200 bg-indigo-50/60 space-y-2.5">
                      <div className="flex items-center justify-between">
                        <div>
                          <label htmlFor="wholesaleAvailable" className="text-sm font-semibold text-indigo-900 cursor-pointer block">
                            Offer on Wholesale
                          </label>
                          <span className="text-[11px] text-indigo-700">
                            {settings.wholesaleEnabled !== true
                              ? 'Wholesale is currently disabled in Business Settings (preserving config).'
                              : 'Enable wholesale price and optional minimum quantity'}
                          </span>
                        </div>
                        <input
                          id="wholesaleAvailable"
                          type="checkbox"
                          checked={form.wholesaleAvailable === true}
                          onChange={e => setForm(prev => ({ ...prev, wholesaleAvailable: e.target.checked }))}
                          className="w-4 h-4 accent-indigo-600"
                        />
                      </div>

                      {form.wholesaleAvailable === true && (
                        <div className="grid grid-cols-2 gap-3 pt-1">
                          <div>
                            <label className="block text-xs font-semibold text-indigo-900 mb-1">Wholesale Price ({settings.currency}) *</label>
                            <input
                              name="wholesalePrice"
                              type="number"
                              value={form.wholesalePrice ?? ''}
                              onChange={handleFormChange}
                              onFocus={(e) => e.target.select()}
                              placeholder="e.g. 4500"
                              className="w-full p-2.5 border border-indigo-200 rounded-lg bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                              min={0}
                            />
                          </div>
                          <div>
                            <label className="block text-xs font-semibold text-indigo-900 mb-1">Min Wholesale Qty</label>
                            <input
                              name="minWholesaleQty"
                              type="number"
                              value={form.minWholesaleQty ?? ''}
                              onChange={handleFormChange}
                              onFocus={(e) => e.target.select()}
                              placeholder="No minimum"
                              className="w-full p-2.5 border border-indigo-200 rounded-lg bg-white focus:ring-2 focus:ring-indigo-500 outline-none"
                              min={1}
                              step={1}
                            />
                          </div>
                        </div>
                      )}
                    </div>
                  )}
                </div>
              )}
              {/* Stock / Asset Quantity */}
              {!form.isService && (
                <div className="grid grid-cols-2 gap-4">
                  <div className={form.isEquipment ? "col-span-2" : ""}>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">{form.isEquipment ? "Asset Quantity" : "Current Stock"}</label>
                    <input name="stock" type="number" value={form.stock} onChange={handleFormChange} onFocus={(e) => e.target.select()} className={`w-full p-2.5 border rounded-lg focus:ring-2 outline-none ${form.isEquipment ? 'focus:ring-amber-400' : 'focus:ring-primary'}`} min={0} />
                  </div>
                  {!form.isEquipment && (
                    <div>
                      <label className="block text-sm font-semibold text-gray-700 mb-1">Reorder Level</label>
                      <input name="reorderLevel" type="number" value={form.reorderLevel} onChange={handleFormChange} onFocus={(e) => e.target.select()} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" min={0} />
                    </div>
                  )}
                </div>
              )}
              {/* Is Service / Equipment checkboxes */}
              <div className="space-y-2">
                {!form.isEquipment && (servicesEnabled || form.isService) && (
                  <div className="flex items-center gap-3 p-3 bg-purple-50 border border-purple-100 rounded-lg">
                    <input type="checkbox" id="isService" name="isService" checked={form.isService} onChange={e => {
                      const checked = e.target.checked;
                      setForm(prev => ({
                        ...prev,
                        isService: checked,
                        ...(checked ? { isEquipment: false, retailAvailable: true, wholesaleAvailable: false, wholesalePrice: null, minWholesaleQty: null } : {}),
                      }));
                    }} className="w-5 h-5 accent-purple-600" />
                    <label htmlFor="isService" className="text-sm font-medium text-purple-800">This is a Service (not a physical product)</label>
                  </div>
                )}

                {!form.isService && (
                  <div className="flex items-center gap-3 p-3 bg-amber-50 border border-amber-100 rounded-lg">
                    <input type="checkbox" id="isEquipment" name="isEquipment" checked={form.isEquipment || false} onChange={e => {
                      const checked = e.target.checked;
                      setForm(prev => ({
                        ...prev,
                        isEquipment: checked,
                        ...(checked ? { isService: false, retailAvailable: false, wholesaleAvailable: false, wholesalePrice: null, minWholesaleQty: null } : { retailAvailable: true }),
                      }));
                    }} className="w-5 h-5 accent-amber-600" />
                    <div>
                      <label htmlFor="isEquipment" className="text-sm font-semibold text-amber-900 block">Business Equipment / Asset</label>
                      <span className="text-xs text-amber-700">Printer, Computer, Copier, Laminator — Excluded from resale inventory valuation</span>
                    </div>
                  </div>
                )}
              </div>
            </div>
            <div className="p-6 border-t bg-gray-50 flex gap-3 justify-end rounded-b-xl">
              <button type="button" onClick={() => setShowModal(false)} className="px-5 py-2 border rounded-lg text-gray-700 hover:bg-gray-100 transition font-medium">Cancel</button>
              <button
                type="submit"
                disabled={isSubmitting}
                className="px-5 py-2 bg-primary text-white rounded-lg font-bold hover:bg-blue-700 transition shadow-md disabled:opacity-50"
              >
                {isSubmitting ? 'Saving...' : editId ? 'Save Changes' : 'Add Product'}
              </button>
            </div>
          </form>
        </div>
      )}

      {/* Delete Confirm */}
      {confirmDelete && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4 transition-all" onClick={() => setConfirmDelete(null)}>
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-xl p-6 max-w-sm w-full text-gray-900 dark:text-gray-100 transition-all" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="w-12 h-12 rounded-full bg-red-100 dark:bg-red-950/60 border border-red-200 dark:border-red-900/80 flex items-center justify-center shrink-0">
                <Trash2 size={22} className="text-red-600 dark:text-red-400" />
              </div>
              <div>
                <h3 className="font-bold text-lg text-gray-900 dark:text-gray-100">Delete Product?</h3>
                <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mt-0.5">This action cannot be undone.</p>
              </div>
            </div>
            <div className="flex gap-3 mt-4">
              <button onClick={() => handleDelete(confirmDelete)} className="flex-1 px-4 py-2.5 bg-red-600 hover:bg-red-700 text-white rounded-xl font-bold text-sm shadow-sm transition active:scale-95">Delete</button>
              <button onClick={() => setConfirmDelete(null)} className="flex-1 px-4 py-2.5 border border-gray-300 dark:border-zinc-700 rounded-xl font-semibold text-sm text-gray-700 dark:text-gray-200 hover:bg-gray-100 dark:hover:bg-zinc-800 transition">Cancel</button>
            </div>
          </div>
        </div>
      )}

      {/* Ream Restock Modal */}
      {reamRestockProduct && (
        <div className="fixed inset-0 bg-black/50 backdrop-blur-sm flex items-center justify-center z-50 p-4 transition-all" onClick={() => setReamRestockProduct(null)}>
          <div className="bg-white dark:bg-zinc-900 border border-gray-200 dark:border-zinc-800 rounded-2xl shadow-xl p-6 max-w-sm w-full text-gray-900 dark:text-gray-100 transition-all" onClick={e => e.stopPropagation()}>
            <h3 className="font-bold text-lg mb-1 text-gray-900 dark:text-gray-100">Restock in Reams</h3>
            <p className="text-xs sm:text-sm text-gray-500 dark:text-gray-400 mb-4">
              <strong>{reamRestockProduct.name}</strong> — Current stock: <strong>{reamRestockProduct.stock.toLocaleString()} sheets</strong><br />
              1 ream = {SHEETS_PER_REAM} sheets
            </p>
            <div className="mb-4">
              <label className="block text-xs font-semibold mb-1">Number of Reams to Add</label>
              <input
                type="number" min={1} step={1}
                className="w-full p-2.5 border rounded-lg text-center font-bold text-lg"
                placeholder="e.g. 3"
                value={reamQty}
                onChange={e => setReamQty(e.target.value)}
                onKeyDown={e => {
                  if (e.key === 'Enter' && reamQty && Number(reamQty) > 0 && !isSubmitting) {
                    e.preventDefault();
                    handleReamRestock();
                  }
                }}
                autoFocus
              />
              {reamQty && Number(reamQty) > 0 && (
                <p className="text-xs text-green-700 mt-1.5 font-medium">
                  Will add {(Number(reamQty) * SHEETS_PER_REAM).toLocaleString()} sheets → New stock: {(reamRestockProduct.stock + Number(reamQty) * SHEETS_PER_REAM).toLocaleString()} sheets
                </p>
              )}
            </div>
            <div className="flex gap-2 justify-end">
              <button onClick={() => setReamRestockProduct(null)} className="px-4 py-2 border rounded-lg text-gray-700 hover:bg-gray-100 font-medium">Cancel</button>
              <button
                onClick={handleReamRestock}
                disabled={isSubmitting || !reamQty || Number(reamQty) <= 0}
                className="px-4 py-2 bg-green-600 text-white rounded-lg font-bold hover:bg-green-700 disabled:opacity-50"
              >
                {isSubmitting ? 'Restocking...' : 'Confirm Restock'}
              </button>
            </div>
          </div>
        </div>
      )}
      {/* Barcode Scanner Modal for Inventory */}
      {showScanner && (
        <BarcodeScanner 
          onScan={(code) => {
            setForm(prev => ({ ...prev, sku: code }));
            setShowScanner(false);
          }}
          onClose={() => setShowScanner(false)}
        />
      )}
    </div>
  );
}
