import { useState, useEffect, useMemo } from 'react';
import { useNavigate } from 'react-router-dom';
import { updateDoc, deleteDoc, query, orderBy, limit } from 'firebase/firestore';
import { safeOnSnapshot, tenantCollection, tenantDoc } from '../lib/firebase';
import { IS_SAAS_ENABLED, getTenantContext } from '../lib/tenantContext';
import { useSettingsStore } from '../store/settingsStore';
import { useCartStore } from '../store/cartStore';
import { useProductStore } from '../store/cartStore';
import { useStationeryStore } from '../store/stationeryStore';
import { useAuthStore } from '../store/authStore';
import {
  ShoppingBag,
  Search,
  Phone,
  Truck,
  Store,
  MessageCircle,
  ExternalLink,
  Trash2,
  Receipt,
  AlertTriangle,
} from 'lucide-react';
import { toast } from 'sonner';
import StorefrontAnalyticsWidget from '../components/StorefrontAnalyticsWidget';

export interface OnlineOrder {
  id: string;
  orderId: string;
  customerName: string;
  customerPhone: string;
  deliveryMethod: 'PICKUP' | 'DELIVERY';
  deliveryAddress: string;
  notes?: string;
  items: {
    id: string;
    name: string;
    category?: string;
    sellingPrice: number;
    quantity: number;
    unit?: string;
    lineTotal: number;
  }[];
  subtotal: number;
  deliveryFee: number;
  total: number;
  currency: string;
  status: 'PENDING' | 'CONFIRMED' | 'COMPLETED' | 'CANCELLED';
  source?: string;
  createdAt: number;
}

export default function OnlineOrders() {
  const navigate = useNavigate();
  const settings = useSettingsStore();
  const user = useAuthStore((s) => s.user);
  const { addItem: addPosItem, clearCart: clearPosCart, setSellingMode: setPosSellingMode } = useCartStore();
  const { products } = useProductStore();
  const { services: stationeryServices, loadStationeryServices } = useStationeryStore();

  const [orders, setOrders] = useState<OnlineOrder[]>([]);
  const [isLoading, setIsLoading] = useState(true);
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<string>('ALL');
  const [selectedOrder, setSelectedOrder] = useState<OnlineOrder | null>(null);
  const [deleteConfirmId, setDeleteConfirmId] = useState<string | null>(null);
  const [isDeleting, setIsDeleting] = useState(false);

  // Subscribe to onlineOrders in real time
  useEffect(() => {
    loadStationeryServices();
    setIsLoading(true);
    const q = query(tenantCollection('onlineOrders'), orderBy('createdAt', 'desc'), limit(150));
    const unsub = safeOnSnapshot(
      q,
      (snapshot) => {
        const loaded = snapshot.docs.map((docSnap) => ({
          id: docSnap.id,
          ...docSnap.data(),
        })) as OnlineOrder[];
        setOrders(loaded);
        setIsLoading(false);
      },
      (error) => {
        console.error('Failed to load online orders', error);
        setIsLoading(false);
      }
    );

    return () => unsub();
  }, []);

  // Filter orders
  const filteredOrders = useMemo(() => {
    return orders.filter((order) => {
      const matchesStatus =
        statusFilter === 'ALL' || order.status === statusFilter;

      const term = searchTerm.trim().toLowerCase();
      const matchesSearch =
        !term ||
        order.orderId?.toLowerCase().includes(term) ||
        order.customerName?.toLowerCase().includes(term) ||
        order.customerPhone?.toLowerCase().includes(term);

      return matchesStatus && matchesSearch;
    });
  }, [orders, statusFilter, searchTerm]);

  // Counts
  const counts = useMemo(() => {
    return {
      all: orders.length,
      pending: orders.filter((o) => o.status === 'PENDING').length,
      confirmed: orders.filter((o) => o.status === 'CONFIRMED').length,
      completed: orders.filter((o) => o.status === 'COMPLETED').length,
      cancelled: orders.filter((o) => o.status === 'CANCELLED').length,
    };
  }, [orders]);

  // Update order status
  const handleUpdateStatus = async (
    orderId: string,
    nextStatus: 'CONFIRMED' | 'COMPLETED' | 'CANCELLED'
  ) => {
    try {
      await updateDoc(tenantDoc('onlineOrders', orderId), {
        status: nextStatus,
        updatedAt: Date.now(),
        updatedBy: user?.name || 'Staff',
      });
      toast.success(`Purchase marked as ${nextStatus}`);
      if (selectedOrder && selectedOrder.id === orderId) {
        setSelectedOrder({ ...selectedOrder, status: nextStatus });
      }
    } catch (err) {
      console.error('Failed to update status', err);
      toast.error('Failed to update purchase status');
    }
  };

  // Convert to POS Cart (Online orders are always Retail)
  const handleTransferToPOS = (order: OnlineOrder) => {
    clearPosCart();
    setPosSellingMode('RETAIL');
    let loadedCount = 0;

    order.items.forEach((item) => {
      // Check if item is a stationery service
      const isStationery = item.id.startsWith('stationery_');
      const rawStationeryId = isStationery ? item.id.replace('stationery_', '') : null;
      const stationeryMatch = rawStationeryId ? stationeryServices.find(s => s.id === rawStationeryId) : null;

      if (stationeryMatch) {
        const matCost = stationeryMatch.materialsUsed.reduce((sum, m) => {
          const product = products.find(p => p.id === m.inventoryItemId);
          return sum + (product?.costPrice || 0) * m.quantityPerUnit;
        }, 0);
        const unitCost = matCost + (stationeryMatch.laborCost || 0) + (stationeryMatch.electricityCost || 0) + (stationeryMatch.otherOverheadCost || 0);

        for (let i = 0; i < item.quantity; i++) {
          addPosItem({
            id: `stationery_${stationeryMatch.id}`,
            name: stationeryMatch.serviceName,
            sku: 'STAT-SVC',
            unitPrice: stationeryMatch.sellingPrice,
            costPrice: unitCost,
            quantity: 1,
            discount: 0,
            isService: true,
            category: 'Stationery Services',
            materialsConsumed: stationeryMatch.materialsUsed.map(m => {
              const product = products.find(p => p.id === m.inventoryItemId);
              return {
                inventoryItemId: m.inventoryItemId,
                quantityPerUnit: m.quantityPerUnit,
                name: product?.name || m.inventoryItemId
              };
            })
          });
        }
        loadedCount++;
      } else {
        const match = products.find((p) => p.id === item.id);
        if (match && match.retailAvailable !== false) {
          // Add existing inventory item respecting available stock
          let addedAll = true;
          for (let i = 0; i < item.quantity; i++) {
            const res = addPosItem({
              id: match.id,
              name: match.name,
              sku: match.sku,
              unitPrice: match.sellingPrice,
              quantity: 1,
              discount: 0,
              isService: match.isService,
              costPrice: match.costPrice,
              category: match.category,
            });
            if (!res.ok) {
              addedAll = false;
              toast.warning(`Limited stock for "${match.name}"`, { description: res.error });
              break;
            }
          }
          if (addedAll || (match.stock ?? 0) > 0 || match.isService) loadedCount++;
        } else {
          // Fallback for items with slight changes
          for (let i = 0; i < item.quantity; i++) {
            addPosItem({
              id: item.id,
              name: item.name,
              sku: '',
              unitPrice: item.sellingPrice,
              quantity: 1,
              discount: 0,
              isService: false,
              costPrice: 0,
              category: item.category || 'Online Order',
            });
          }
          loadedCount++;
        }
      }
    });

    toast.success(`Transferred ${loadedCount} items to POS terminal`);
    navigate('/pos');
  };

  // Direct WhatsApp follow up with customer
  const handleWhatsAppCustomer = (order: OnlineOrder) => {
    const cleanPhone = order.customerPhone.replace(/[^0-9]/g, '');
    const msg = `Hello ${order.customerName}! 👋 This is ${settings.companyName || 'MsikaFlo'}. We have received your purchase request #${order.orderId} (Total: ${order.currency} ${order.total.toLocaleString()}). How would you like to proceed with payment and fulfillment?`;
    window.open(`https://wa.me/${cleanPhone}?text=${encodeURIComponent(msg)}`, '_blank');
  };

  // Delete an order
  const handleDeleteOrder = async (orderId: string) => {
    setIsDeleting(true);
    try {
      await deleteDoc(tenantDoc('onlineOrders', orderId));
      toast.success('Purchase record deleted');
      if (selectedOrder?.id === orderId) setSelectedOrder(null);
      setDeleteConfirmId(null);
    } catch (err) {
      console.error('Failed to delete purchase', err);
      toast.error('Failed to delete purchase');
    } finally {
      setIsDeleting(false);
    }
  };

  const getStatusBadge = (status: string) => {
    switch (status) {
      case 'PENDING':
        return (
          <span className="px-2.5 py-1 text-xs font-black bg-amber-100 text-amber-800 rounded-full border border-amber-200 animate-pulse">
            Pending WhatsApp
          </span>
        );
      case 'CONFIRMED':
        return (
          <span className="px-2.5 py-1 text-xs font-black bg-blue-100 text-blue-800 rounded-full border border-blue-200">
            Confirmed
          </span>
        );
      case 'COMPLETED':
        return (
          <span className="px-2.5 py-1 text-xs font-black bg-emerald-100 text-emerald-800 rounded-full border border-emerald-200">
            Completed
          </span>
        );
      case 'CANCELLED':
        return (
          <span className="px-2.5 py-1 text-xs font-black bg-slate-100 text-slate-600 rounded-full border border-slate-200">
            Cancelled
          </span>
        );
      default:
        return null;
    }
  };

  return (
    <div className="flex-1 p-2 sm:p-4 md:p-6 w-full space-y-6">
      {/* Top Header */}
      <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-4 border-b border-gray-200 pb-5">
        <div>
          <h1 className="text-2xl sm:text-3xl font-black text-gray-900 flex items-center gap-3">
            <ShoppingBag className="text-blue-600" />
            <span>WhatsApp Online Purchases</span>
          </h1>
          <p className="text-xs sm:text-sm text-gray-500 mt-1">
            Real-time incoming purchases placed by customers through your public online storefront.
          </p>
        </div>

        <div className="flex items-center gap-2 sm:gap-3">
          <button
            onClick={() => {
              const ctx = getTenantContext();
              const publicUrl = IS_SAAS_ENABLED && ctx?.slug ? `/s/${ctx.slug}` : '/store';
              window.open(publicUrl, '_blank');
            }}
            className="px-3.5 py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs rounded-xl border border-blue-200 transition flex items-center gap-1.5 cursor-pointer"
          >
            <ExternalLink size={14} />
            <span>View Public Store</span>
          </button>
        </div>
      </div>

      {/* Live Storefront Visitor Analytics & Growth */}
      <StorefrontAnalyticsWidget />

      {/* Stats / Status Chips */}
      <div className="grid grid-cols-2 sm:grid-cols-3 lg:grid-cols-5 gap-3">
        <button
          onClick={() => setStatusFilter('ALL')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
            statusFilter === 'ALL'
              ? 'bg-blue-600 text-white border-blue-600 shadow-sm'
              : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
          }`}
        >
          <div className="text-[11px] font-bold uppercase opacity-80">All Purchases</div>
          <div className="text-xl font-black mt-0.5">{counts.all}</div>
        </button>

        <button
          onClick={() => setStatusFilter('PENDING')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
            statusFilter === 'PENDING'
              ? 'bg-amber-500 text-white border-amber-500 shadow-sm'
              : 'bg-white text-amber-700 border-gray-200 hover:bg-amber-50/50'
          }`}
        >
          <div className="text-[11px] font-bold uppercase opacity-80">Pending Attention</div>
          <div className="text-xl font-black mt-0.5">{counts.pending}</div>
        </button>

        <button
          onClick={() => setStatusFilter('CONFIRMED')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
            statusFilter === 'CONFIRMED'
              ? 'bg-blue-500 text-white border-blue-500 shadow-sm'
              : 'bg-white text-blue-700 border-gray-200 hover:bg-blue-50/50'
          }`}
        >
          <div className="text-[11px] font-bold uppercase opacity-80">Confirmed</div>
          <div className="text-xl font-black mt-0.5">{counts.confirmed}</div>
        </button>

        <button
          onClick={() => setStatusFilter('COMPLETED')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer ${
            statusFilter === 'COMPLETED'
              ? 'bg-emerald-600 text-white border-emerald-600 shadow-sm'
              : 'bg-white text-emerald-700 border-gray-200 hover:bg-emerald-50/50'
          }`}
        >
          <div className="text-[11px] font-bold uppercase opacity-80">Completed</div>
          <div className="text-xl font-black mt-0.5">{counts.completed}</div>
        </button>

        <button
          onClick={() => setStatusFilter('CANCELLED')}
          className={`p-3.5 rounded-2xl border text-left transition cursor-pointer col-span-2 sm:col-span-1 ${
            statusFilter === 'CANCELLED'
              ? 'bg-slate-700 text-white border-slate-700 shadow-sm'
              : 'bg-white text-slate-700 border-gray-200 hover:bg-slate-50'
          }`}
        >
          <div className="text-[11px] font-bold uppercase opacity-80">Cancelled</div>
          <div className="text-xl font-black mt-0.5">{counts.cancelled}</div>
        </button>
      </div>

      {/* Search Input */}
      <div className="relative">
        <Search className="absolute left-3.5 top-3 text-gray-400" size={18} />
        <input
          type="text"
          placeholder="Search purchases by customer name, phone number, or Purchase ID..."
          value={searchTerm}
          onChange={(e) => setSearchTerm(e.target.value)}
          className="w-full pl-10 pr-4 py-2.5 bg-white rounded-xl border border-gray-200 text-xs sm:text-sm font-medium focus:ring-2 focus:ring-blue-600 outline-none"
        />
      </div>

      {/* Purchases Table & Cards */}
      {isLoading ? (
        <div className="p-12 text-center text-gray-400">Loading incoming purchases...</div>
      ) : filteredOrders.length === 0 ? (
        <div className="bg-white rounded-2xl border border-gray-200 p-12 text-center max-w-md mx-auto space-y-3">
          <div className="w-14 h-14 bg-gray-100 text-gray-400 rounded-full flex items-center justify-center mx-auto">
            <ShoppingBag size={28} />
          </div>
          <h3 className="font-bold text-gray-800 text-base">No online purchases found</h3>
          <p className="text-xs text-gray-500">
            {searchTerm || statusFilter !== 'ALL'
              ? 'Try adjusting your search or filters.'
              : 'When customers make purchases on your WhatsApp storefront, they will appear here in real time.'}
          </p>
        </div>
      ) : (
        <div className="grid grid-cols-1 lg:grid-cols-3 gap-6">
          {/* Order Cards List */}
          <div className="lg:col-span-2 space-y-3">
            {filteredOrders.map((order) => {
              const isSelected = selectedOrder?.id === order.id;
              const dateStr = new Date(order.createdAt).toLocaleString('en-GB', {
                day: '2-digit',
                month: 'short',
                hour: '2-digit',
                minute: '2-digit',
              });

              return (
                <div
                  key={order.id}
                  onClick={() => {
                    setSelectedOrder(order);
                    setDeleteConfirmId(null);
                  }}
                  className={`bg-white rounded-2xl border p-4 sm:p-5 transition cursor-pointer ${
                    isSelected
                      ? 'border-blue-600 ring-2 ring-blue-600/10 shadow-md'
                      : 'border-gray-200 hover:border-gray-300 hover:shadow-xs'
                  }`}
                >
                  <div className="flex items-start justify-between gap-3">
                    <div>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-black text-sm text-gray-900">
                          #{order.orderId}
                        </span>
                        {getStatusBadge(order.status)}
                      </div>
                      <h4 className="font-bold text-gray-900 text-base mt-1">
                        {order.customerName}
                      </h4>
                      <p className="text-xs text-gray-500 flex items-center gap-1 mt-0.5">
                        <Phone size={12} className="text-gray-400" />
                        {order.customerPhone}
                      </p>
                    </div>

                    <div className="text-right">
                      <div className="text-base sm:text-lg font-black text-blue-600">
                        {order.currency} {order.total.toLocaleString()}
                      </div>
                      <span className="text-[10px] text-gray-400 font-medium block mt-0.5">
                        {dateStr}
                      </span>
                    </div>
                  </div>

                  {/* Summary row */}
                  <div className="mt-3 pt-3 border-t border-gray-100 flex flex-wrap items-center justify-between gap-2 text-xs">
                    <div className="flex items-center gap-2 text-gray-600">
                      {order.deliveryMethod === 'DELIVERY' ? (
                        <span className="inline-flex items-center gap-1 font-semibold text-indigo-700 bg-indigo-50 px-2 py-0.5 rounded-md">
                          <Truck size={12} /> Delivery: {order.deliveryAddress}
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 font-semibold text-emerald-700 bg-emerald-50 px-2 py-0.5 rounded-md">
                          <Store size={12} /> Store Pickup
                        </span>
                      )}
                      <span>&bull;</span>
                      <span>
                        {order.items?.length || 0} item{(order.items?.length || 0) === 1 ? '' : 's'}
                      </span>
                    </div>

                    {/* Quick WhatsApp Button */}
                    <button
                      onClick={(e) => {
                        e.stopPropagation();
                        handleWhatsAppCustomer(order);
                      }}
                      className="px-3 py-1 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 rounded-lg font-bold text-xs border border-emerald-200 transition flex items-center gap-1.5"
                    >
                      <MessageCircle size={13} />
                      <span>WhatsApp Customer</span>
                    </button>
                  </div>
                </div>
              );
            })}
          </div>

          {/* Selected Order Details Panel */}
          <div className="lg:col-span-1">
            {selectedOrder ? (
              <div className="bg-white rounded-2xl border border-gray-200 p-5 space-y-5 sticky top-6 shadow-sm">
                <div className="flex items-center justify-between border-b border-gray-100 pb-3">
                  <div>
                    <span className="text-xs font-mono font-bold text-gray-400">Purchase Details</span>
                    <h3 className="text-lg font-black text-gray-900">#{selectedOrder.orderId}</h3>
                  </div>
                  {getStatusBadge(selectedOrder.status)}
                </div>

                {/* Customer Details */}
                <div className="space-y-2 text-xs">
                  <div className="font-bold text-gray-500 uppercase tracking-wider text-[10px]">
                    Customer Information
                  </div>
                  <div className="p-3 bg-gray-50 rounded-xl space-y-1.5">
                    <div className="font-bold text-gray-900 text-sm">
                      {selectedOrder.customerName}
                    </div>
                    <div className="text-gray-600 flex items-center gap-1.5">
                      <Phone size={13} className="text-gray-400" />
                      <span>{selectedOrder.customerPhone}</span>
                    </div>
                    <div className="text-gray-600 flex items-center gap-1.5">
                      {selectedOrder.deliveryMethod === 'DELIVERY' ? (
                        <>
                          <Truck size={13} className="text-indigo-600 shrink-0" />
                          <span>Address: {selectedOrder.deliveryAddress}</span>
                        </>
                      ) : (
                        <>
                          <Store size={13} className="text-emerald-600 shrink-0" />
                          <span>Fulfillment: In-Store Pickup</span>
                        </>
                      )}
                    </div>
                    {selectedOrder.notes && (
                      <div className="text-gray-700 italic border-t border-gray-200/80 pt-1.5 mt-1.5">
                        &quot;{selectedOrder.notes}&quot;
                      </div>
                    )}
                  </div>
                </div>

                {/* Items Ordered */}
                <div className="space-y-2">
                  <div className="font-bold text-gray-500 uppercase tracking-wider text-[10px]">
                    Items Breakdown
                  </div>
                  <div className="space-y-2 max-h-48 overflow-y-auto pr-1">
                    {selectedOrder.items?.map((item, idx) => (
                      <div
                        key={idx}
                        className="flex items-center justify-between text-xs p-2 bg-gray-50 rounded-lg"
                      >
                        <div className="min-w-0 pr-2">
                          <div className="font-bold text-gray-800 truncate">{item.name}</div>
                          <span className="text-gray-400 text-[11px]">
                            {item.quantity} &times; {selectedOrder.currency}{' '}
                            {item.sellingPrice.toLocaleString()}
                          </span>
                        </div>
                        <span className="font-bold text-gray-900">
                          {selectedOrder.currency} {item.lineTotal.toLocaleString()}
                        </span>
                      </div>
                    ))}
                  </div>

                  <div className="pt-2 border-t border-gray-100 space-y-1 text-xs">
                    <div className="flex justify-between text-gray-500">
                      <span>Subtotal:</span>
                      <span>
                        {selectedOrder.currency} {selectedOrder.subtotal?.toLocaleString()}
                      </span>
                    </div>
                    {selectedOrder.deliveryMethod === 'DELIVERY' && (
                      <div className="flex justify-between text-gray-500">
                        <span>Delivery Fee:</span>
                        <span>
                          {selectedOrder.currency} {selectedOrder.deliveryFee?.toLocaleString()}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between font-black text-sm text-gray-900 pt-1 border-t">
                      <span>Grand Total:</span>
                      <span className="text-blue-600">
                        {selectedOrder.currency} {selectedOrder.total?.toLocaleString()}
                      </span>
                    </div>
                  </div>
                </div>

                {/* Action Buttons */}
                <div className="space-y-2 pt-2">
                  {/* Process as POS Sale */}
                  <button
                    onClick={() => handleTransferToPOS(selectedOrder)}
                    className="w-full py-2.5 bg-blue-600 hover:bg-blue-700 text-white font-bold text-xs rounded-xl shadow-xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                  >
                    <Receipt size={15} />
                    <span>Load into POS & Checkout</span>
                  </button>

                  {/* Status Buttons */}
                  <div className="grid grid-cols-2 gap-2">
                    {selectedOrder.status !== 'CONFIRMED' && (
                      <button
                        onClick={() => handleUpdateStatus(selectedOrder.id, 'CONFIRMED')}
                        className="py-2 bg-blue-50 hover:bg-blue-100 text-blue-700 font-bold text-xs rounded-xl border border-blue-200 transition"
                      >
                        Confirm Purchase
                      </button>
                    )}
                    {selectedOrder.status !== 'COMPLETED' && (
                      <button
                        onClick={() => handleUpdateStatus(selectedOrder.id, 'COMPLETED')}
                        className="py-2 bg-emerald-50 hover:bg-emerald-100 text-emerald-700 font-bold text-xs rounded-xl border border-emerald-200 transition"
                      >
                        Mark Completed
                      </button>
                    )}
                    {selectedOrder.status !== 'CANCELLED' && (
                      <button
                        onClick={() => handleUpdateStatus(selectedOrder.id, 'CANCELLED')}
                        className="py-2 bg-rose-50 hover:bg-rose-100 text-rose-700 font-bold text-xs rounded-xl border border-rose-200 transition"
                      >
                        Cancel Purchase
                      </button>
                    )}
                  </div>

                  {/* WhatsApp Button */}
                  <button
                    onClick={() => handleWhatsAppCustomer(selectedOrder)}
                    className="w-full py-2 bg-emerald-600 hover:bg-emerald-700 text-white font-bold text-xs rounded-xl transition flex items-center justify-center gap-1.5"
                  >
                    <MessageCircle size={15} />
                    <span>Message Customer on WhatsApp</span>
                  </button>

                  {/* Delete Button / In-App Confirmation Card */}
                  {user?.role === 'ADMIN' && (
                    <div className="pt-1">
                      {deleteConfirmId === selectedOrder.id ? (
                        <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl space-y-2 text-xs">
                          <div className="flex items-center gap-1.5 text-rose-800 font-bold">
                            <AlertTriangle size={15} className="text-rose-600 shrink-0" />
                            <span>Permanently delete this purchase?</span>
                          </div>
                          <p className="text-rose-600 text-[11px] leading-tight">
                            Record #{selectedOrder.orderId} will be permanently removed.
                          </p>
                          <div className="flex items-center gap-2 pt-1">
                            <button
                              onClick={() => handleDeleteOrder(selectedOrder.id)}
                              disabled={isDeleting}
                              className="flex-1 py-1.5 bg-rose-600 hover:bg-rose-700 text-white rounded-lg font-bold text-xs transition cursor-pointer disabled:opacity-50"
                            >
                              {isDeleting ? 'Deleting...' : 'Yes, Delete'}
                            </button>
                            <button
                              onClick={() => setDeleteConfirmId(null)}
                              disabled={isDeleting}
                              className="flex-1 py-1.5 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 rounded-lg font-semibold text-xs transition cursor-pointer"
                            >
                              Cancel
                            </button>
                          </div>
                        </div>
                      ) : (
                        <button
                          onClick={() => setDeleteConfirmId(selectedOrder.id)}
                          className="w-full py-1.5 text-gray-400 hover:text-rose-600 font-semibold text-[11px] transition flex items-center justify-center gap-1 cursor-pointer"
                        >
                          <Trash2 size={12} />
                          <span>Delete purchase record</span>
                        </button>
                      )}
                    </div>
                  )}
                </div>
              </div>
            ) : (
              <div className="bg-gray-50 rounded-2xl border border-dashed border-gray-200 p-8 text-center text-xs text-gray-400">
                Select a purchase from the list to view complete details, items, and fulfillment options.
              </div>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
