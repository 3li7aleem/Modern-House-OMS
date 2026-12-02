

import React, { useState, useMemo } from 'react';
import { useAppContext } from '../contexts/AppContext';
import { Order, OrderItem } from '../types';
import { useTranslation } from '../contexts/LanguageContext';
import { useSettings } from '../contexts/SettingsContext';
import { sendOrderReadyWhatsApp, sendOverduePaymentWhatsApp } from '../lib/whatsappService';
import NewOrderModal from '../components/sales/NewInvoiceModal';
import PrintOrderModal from '../components/sales/PrintInvoiceModal';
import OrderDetailsModal from '../components/sales/OrderDetailsModal';
import { DollarSign, CalendarDays, Edit, Printer, Trash2, Eye, Download, MessageSquare, Bell, CheckCircle2, X } from 'lucide-react';

const OrdersScreen: React.FC = () => {
  const { orders, customers, employees, addOrder, updateOrder, updateOrderStatus, products, deleteOrder, isAdmin, globalSearchQuery, navigationFilter, setNavigationFilter } = useAppContext();
  const { t, formatCurrency, formatDate, formatTime } = useTranslation();
  const { settings, whatsAppSettings } = useSettings();
  const [isModalOpen, setIsModalOpen] = useState(false);
  const [orderToEdit, setOrderToEdit] = useState<Order | null>(null);
  const [orderToPrint, setOrderToPrint] = useState<Order | null>(null);
  const [orderToView, setOrderToView] = useState<Order | null>(null);
  const [orderToDelete, setOrderToDelete] = useState<Order | null>(null);
  const [searchQuery, setSearchQuery] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | Order['status']>('ALL');
  const [whatsAppToast, setWhatsAppToast] = useState<string>('');
  const [readyPromptOrder, setReadyPromptOrder] = useState<Order | null>(null);

  React.useEffect(() => {
    if (navigationFilter?.screen === 'orders' && navigationFilter.filter) {
      if (['ALL', 'Pending', 'Shipped', 'Completed', 'Cancelled'].includes(navigationFilter.filter)) {
        setStatusFilter(navigationFilter.filter as any);
      }
      setNavigationFilter?.(null);
    }
  }, [navigationFilter, setNavigationFilter]);

  React.useEffect(() => {
        if (globalSearchQuery !== undefined) {
             setSearchQuery(globalSearchQuery);
        }
  }, [globalSearchQuery]);

  const todayRevenue = useMemo(() => {
    const todayStr = new Date().toDateString();
    return orders.filter(o => new Date(o.date).toDateString() === todayStr)
                 .reduce((sum, o) => sum + o.total, 0);
  }, [orders]);

  const thisMonthRevenue = useMemo(() => {
    const today = new Date();
    return orders.filter(o => {
        const d = new Date(o.date);
        return d.getMonth() === today.getMonth() && d.getFullYear() === today.getFullYear();
    }).reduce((sum, o) => sum + o.total, 0);
  }, [orders]);

  const { language } = useTranslation();
  const isAr = language === 'ar';
  const getCustomerName = (id: string, fallbackName?: string) => {
    if (fallbackName && fallbackName.trim() && fallbackName !== 'عميل نقدي' && fallbackName !== 'Cash Customer') {
      return fallbackName;
    }
    if (!id || id === 'Walk-in' || id === 'cash') return fallbackName || (isAr ? 'عميل نقدي' : 'Cash Customer');
    return customers.find(c => c.id === id)?.name || fallbackName || (isAr ? 'عميل نقدي' : 'Cash Customer');
  };
  const getEmployeeName = (id: string) => employees.find(e => e.id === id)?.name || (isAr ? 'مدير النظام' : 'Admin');
  
  const calculateOrderProfit = (order: Order) => {
    return order.items.reduce((acc, item) => {
        const product = products.find(p => p.id === item.productId);
        if (product) {
            return acc + (product.salePrice - product.purchasePrice) * item.quantity;
        }
        return acc;
    }, 0);
  };

  const filteredOrders = useMemo(() => {
    const lowercasedQuery = searchQuery.toLowerCase();
    return orders.filter(order => {
        if (statusFilter !== 'ALL' && order.status !== statusFilter) return false;
        if (!searchQuery) return true;
        return (
            order.id.toLowerCase().includes(lowercasedQuery) ||
            order.orderNumber.toLowerCase().includes(lowercasedQuery) ||
            (order.customerPhone || '').toLowerCase().includes(lowercasedQuery) ||
            getCustomerName(order.customerId, order.customerName).toLowerCase().includes(lowercasedQuery)
        );
    });
  }, [orders, searchQuery, statusFilter, customers, getCustomerName]);

  const showToast = (msg: string) => {
    setWhatsAppToast(msg);
    setTimeout(() => setWhatsAppToast(''), 4000);
  };

  const handleSendOrderReadyAlert = async (order: Order) => {
    const customer = customers.find(c => c.id === order.customerId);
    if (!customer?.phone) {
      alert(isAr ? 'لا يوجد رقم هاتف مسجل لهذا العميل لإرسال تنبيه الواتساب.' : 'No customer phone number available.');
      return;
    }
    const res = await sendOrderReadyWhatsApp({
      phone: customer.phone,
      customerName: customer.name || (isAr ? 'عزيزنا العميل' : 'Valued Customer'),
      orderNumber: order.orderNumber || order.id,
      totalFormatted: formatCurrency(order.total),
      language: isAr ? 'ar' : 'en',
      publicServerUrl: settings.invoiceSettings?.publicServerUrl,
      config: whatsAppSettings
    });
    setReadyPromptOrder(null);
    showToast(
      res.method === 'api'
        ? (isAr ? `تم إرسال تنبيه جاهزية الطلب ${order.orderNumber} تلقائياً للعميل ${customer.name}` : `Order ${order.orderNumber} ready alert sent via API`)
        : (isAr ? `تم فتح واتساب لتنبيه العميل ${customer.name} بجاهزية الطلب ${order.orderNumber}` : `Opened WhatsApp for ${customer.name}`)
    );
  };

  const handleSendOrderPaymentReminder = async (order: Order) => {
    const customer = customers.find(c => c.id === order.customerId);
    if (!customer?.phone) {
      alert(isAr ? 'لا يوجد رقم هاتف مسجل لهذا العميل.' : 'No customer phone number available.');
      return;
    }
    const res = await sendOverduePaymentWhatsApp({
      phone: customer.phone,
      customerName: customer.name || (isAr ? 'عزيزنا العميل' : 'Valued Customer'),
      referenceNumber: isAr ? `الطلب رقم ${order.orderNumber}` : `Order #${order.orderNumber}`,
      amountDueFormatted: formatCurrency(order.total),
      dueDate: formatDate(order.date),
      language: isAr ? 'ar' : 'en',
      config: whatsAppSettings
    });
    showToast(
      res.method === 'api'
        ? (isAr ? `تم إرسال تذكير الدفع للعميل ${customer.name} بنجاح` : `Payment reminder sent to ${customer.name}`)
        : (isAr ? `تم فتح واتساب لتذكير العميل ${customer.name} بدفعة الطلب ${order.orderNumber}` : `Opened payment reminder for ${customer.name}`)
    );
  };

  const handleOrderStatusChange = async (order: Order, nextStatus: Order['status']) => {
    await updateOrderStatus(order.id, nextStatus);
    const customer = customers.find(c => c.id === order.customerId);
    if ((nextStatus === 'Completed' || nextStatus === 'Shipped') && customer?.phone && whatsAppSettings.autoSendOrderReady !== false) {
      if (whatsAppSettings.provider !== 'direct') {
        await sendOrderReadyWhatsApp({
          phone: customer.phone,
          customerName: customer.name,
          orderNumber: order.orderNumber || order.id,
          totalFormatted: formatCurrency(order.total),
          language: isAr ? 'ar' : 'en',
          publicServerUrl: settings.invoiceSettings?.publicServerUrl,
          config: whatsAppSettings,
          fallbackToWaMe: false
        });
        showToast(isAr ? `تم إرسال إشعار جاهزية الطلب ${order.orderNumber} آلياً للعميل ${customer.name}` : `Auto WhatsApp ready alert sent for ${order.orderNumber}`);
      } else {
        setReadyPromptOrder({ ...order, status: nextStatus });
      }
    }
  };

  const handleSaveOrUpdate = async (orderData: Omit<Order, 'id' | 'orderNumber' | 'status'>, deliveryOption: 'none' | 'charge' | 'free') => {
    try {
        if (orderToEdit) {
            await updateOrder(orderToEdit.id, orderData, orderToEdit.items);
        } else {
            await addOrder(orderData, deliveryOption);
        }
        setIsModalOpen(false);
        setOrderToEdit(null);
    } catch (error: any) {
        console.error("Failed to save order:", error);
        alert(`Error saving order: ${error.message}`);
        throw error; // Re-throw to allow modal to handle its state
    }
  };
  
  const handleModalClose = () => {
    setIsModalOpen(false);
    setOrderToEdit(null);
  };
  
  const handleOpenNewOrderModal = () => {
    setOrderToEdit(null);
    setIsModalOpen(true);
  };

  const handleOpenEditOrderModal = (order: Order) => {
    setOrderToEdit(order);
    setIsModalOpen(true);
  };

  const handleEditClick = (order: Order) => {
    if (!isAdmin()) {
      alert(t('general.admin_required') || 'This action requires the manager user privileges.');
      return;
    }
    handleOpenEditOrderModal(order);
  };

  const handlePrintClick = (order: Order) => {
    if (!isAdmin()) {
      alert(t('general.admin_required') || 'This action requires the manager user privileges.');
      return;
    }
    setOrderToPrint(order);
  };

  const handleDetailsClick = (order: Order) => {
    if (!isAdmin()) {
      alert(t('general.admin_required') || 'This action requires the manager user privileges.');
      return;
    }
    setOrderToView(order);
  };

  const handleDeleteOrder = (order: Order) => {
      if (isAdmin()) {
          setOrderToDelete(order);
      } else {
          alert(t('general.admin_required') || 'This action requires the manager user privileges.');
      }
  };

  const exportToExcel = () => {
    // Generate headers
    const headers = [
      t('orders.table.order') || 'Order Number',
      t('orders.table.date') || 'Date',
      'Time',
      t('orders.table.customer') || 'Customer',
      t('orders.table.salesperson') || 'Salesperson',
      t('orders.print_modal.subtotal') || 'Subtotal',
      t('orders.modal.discount') || 'Discount %',
      t('orders.print_modal.vat') || 'VAT Amount',
      t('orders.print_modal.delivery_fee') || 'Delivery Fee',
      t('orders.table.total') || 'Total',
      t('orders.table.net_profit') || 'Net Profit',
      t('orders.table.payment') || 'Payment Method'
    ];

    // Build rows
    const rows = filteredOrders.map(order => {
      const orderVatAmount = order.items.reduce((sum, item) => sum + (item.vatAmount || 0), 0);
      return [
        order.orderNumber,
        formatDate(order.date),
        formatTime(order.date),
        `"${getCustomerName(order.customerId).replace(/"/g, '""')}"`,
        `"${getEmployeeName(order.employeeId).replace(/"/g, '""')}"`,
        order.subtotal.toFixed(2),
        `${order.discount}%`,
        orderVatAmount.toFixed(2),
        (order.deliveryFee || 0).toFixed(2),
        order.total.toFixed(2),
        calculateOrderProfit(order).toFixed(2),
        order.paymentMethod
      ];
    });

    const csvContent = [
      headers.join(','),
      ...rows.map(e => e.join(','))
    ].join('\n');

    // Add BOM for proper Arabic support inside Excel
    const blob = new Blob(['\uFEFF' + csvContent], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url;
    link.setAttribute('download', `orders_export_${new Date().toISOString().slice(0, 10)}.csv`);
    document.body.appendChild(link);
    link.click();
    document.body.removeChild(link);
  };

  return (
    <div>
      <div className="flex flex-col gap-4 sm:flex-row sm:justify-between sm:items-center">
        <h3 className="text-3xl font-medium text-text-primary dark:text-dark-text-primary">{t('orders.title')}</h3>
        <div className="flex items-center gap-2">
          <button 
            onClick={exportToExcel}
            className="flex items-center gap-2 px-4 py-2 border border-emerald-600 dark:border-emerald-500 text-emerald-600 dark:text-emerald-400 font-medium rounded-md hover:bg-emerald-50 dark:hover:bg-emerald-950/30 transition shadow-sm text-sm"
          >
            <Download className="w-4 h-4" />
            <span>{t('orders.export_button') || 'Export Orders'}</span>
          </button>
          <button 
            onClick={handleOpenNewOrderModal}
            className="px-4 py-2 bg-primary text-white rounded-md hover:bg-primary-hover transition text-sm font-medium"
          >
            {t('orders.new_order_button')}
          </button>
        </div>
      </div>

      <div className="mt-6 grid grid-cols-1 md:grid-cols-2 gap-4">
        <div className="bg-card dark:bg-dark-card shadow-sm rounded-lg p-6 flex items-center space-x-4 rtl:space-x-reverse border border-border dark:border-dark-border">
            <div className="p-3 bg-blue-100 text-blue-600 rounded-full dark:bg-blue-900/30 dark:text-blue-400">
                <DollarSign className="w-8 h-8" />
            </div>
            <div>
                <p className="text-sm font-medium text-text-secondary dark:text-dark-text-secondary">{t('orders.daily_revenue')}</p>
                <p className="text-2xl font-bold text-text-primary dark:text-dark-text-primary">{formatCurrency(todayRevenue)}</p>
            </div>
        </div>
        <div className="bg-card dark:bg-dark-card shadow-sm rounded-lg p-6 flex items-center space-x-4 rtl:space-x-reverse border border-border dark:border-dark-border">
            <div className="p-3 bg-green-100 text-green-600 rounded-full dark:bg-green-900/30 dark:text-green-400">
                <CalendarDays className="w-8 h-8" />
            </div>
            <div>
                <p className="text-sm font-medium text-text-secondary dark:text-dark-text-secondary">{t('orders.monthly_revenue')}</p>
                <p className="text-2xl font-bold text-text-primary dark:text-dark-text-primary">{formatCurrency(thisMonthRevenue)}</p>
            </div>
        </div>
      </div>
      
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <input
            type="text"
            value={searchQuery}
            onChange={(e) => setSearchQuery(e.target.value)}
            placeholder={t('orders.search_placeholder')}
            className="w-full sm:w-64 md:w-96 ps-4 pe-4 py-2 text-sm text-foreground placeholder-text-secondary bg-background border border-border rounded-lg focus:outline-none focus:ring-2 focus:ring-primary focus:border-transparent dark:bg-dark-background dark:border-dark-border dark:text-dark-foreground dark:placeholder-dark-text-secondary"
        />

        <div className="flex flex-wrap items-center gap-1.5">
          {(['ALL', 'Pending', 'Shipped', 'Completed', 'Cancelled'] as const).map(st => (
            <button
              key={st}
              type="button"
              onClick={() => setStatusFilter(st)}
              className={`px-3 py-1.5 rounded-lg text-xs font-bold transition cursor-pointer ${
                statusFilter === st
                  ? 'bg-primary text-white shadow-xs'
                  : 'bg-card dark:bg-dark-card border border-border dark:border-dark-border text-text-secondary hover:text-text-primary'
              }`}
            >
              {st === 'ALL' ? (isAr ? 'الكل' : 'All') :
               st === 'Pending' ? (isAr ? 'قيد التجهيز / معلق' : 'Pending') :
               st === 'Shipped' ? (isAr ? 'جاهز للشحن' : 'Shipped') :
               st === 'Completed' ? (isAr ? 'جاهز / مكتمل' : 'Completed') :
               (isAr ? 'ملغي' : 'Cancelled')}
            </button>
          ))}
        </div>
      </div>

      {whatsAppToast && (
        <div className="mt-3 p-3 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-xs font-bold text-emerald-700 dark:text-emerald-300 flex items-center gap-2">
          <CheckCircle2 className="w-4 h-4 shrink-0" />
          <span>{whatsAppToast}</span>
        </div>
      )}

      {readyPromptOrder && (
        <div className="mt-3 p-3.5 rounded-xl bg-emerald-50 dark:bg-emerald-950/30 border border-emerald-300 dark:border-emerald-800 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs font-bold text-emerald-800 dark:text-emerald-200">
            {isAr
              ? `تم تحديث حالة الطلب ${readyPromptOrder.orderNumber} — هل ترغب بإرسال تنبيه جاهزية للعميل عبر واتساب الآن؟`
              : `Order ${readyPromptOrder.orderNumber} updated — send WhatsApp ready alert now?`}
          </span>
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={() => handleSendOrderReadyAlert(readyPromptOrder)}
              className="px-3.5 py-1.5 rounded-lg bg-emerald-600 hover:bg-emerald-500 text-white text-xs font-bold flex items-center gap-1.5 cursor-pointer"
            >
              <MessageSquare className="w-3.5 h-3.5" />
              <span>{isAr ? 'إرسال تنبيه الجاهزية عبر واتساب' : 'Send Ready Alert'}</span>
            </button>
            <button
              type="button"
              onClick={() => setReadyPromptOrder(null)}
              className="p-1.5 text-slate-400 hover:text-slate-600 cursor-pointer"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
        </div>
      )}

      <div className="mt-4 bg-card shadow-lg rounded-lg overflow-hidden dark:bg-dark-card">
         <div className="overflow-x-auto">
            <table className="w-full text-xs sm:text-sm text-left rtl:text-right text-text-secondary dark:text-dark-text-secondary">
                <thead className="text-xs uppercase bg-gray-50 dark:bg-gray-700 dark:text-gray-400">
                    <tr>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.order')}</th>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.date')}</th>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.customer')}</th>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.salesperson')}</th>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.total')}</th>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.discount')}</th>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.net_profit')}</th>
                        <th scope="col" className="px-3.5 py-3">{t('orders.table.payment')}</th>
                        <th scope="col" className="px-3 py-3 text-center">{isAr ? 'الحالة' : 'Status'}</th>
                        <th scope="col" className="px-3.5 py-3 text-center">{t('orders.table.actions')}</th>
                    </tr>
                </thead>
                <tbody>
                    {filteredOrders.map((order: Order) => (
                        <tr key={order.id} className="bg-card border-b dark:bg-dark-card dark:border-dark-border hover:bg-gray-50 dark:hover:bg-gray-600">
                            <td className="px-3.5 py-3.5 font-medium text-text-primary whitespace-nowrap dark:text-white">{order.orderNumber}</td>
                            <td className="px-3.5 py-3.5 whitespace-nowrap">
                                <div>{formatDate(order.date)}</div>
                                <div className="text-xs text-text-secondary dark:text-gray-400">{formatTime(order.date)}</div>
                            </td>
                            <td className="px-3.5 py-3.5">
                              <div className="font-medium text-slate-900 dark:text-white">{getCustomerName(order.customerId, order.customerName)}</div>
                              {order.customerPhone && (
                                <div className="text-[11px] font-mono text-slate-400">{order.customerPhone}</div>
                              )}
                            </td>
                            <td className="px-3.5 py-3.5">{getEmployeeName(order.employeeId)}</td>
                            <td className="px-3.5 py-3.5 font-semibold text-green-600 whitespace-nowrap">{formatCurrency(order.total)}</td>
                            <td className="px-3.5 py-3.5 text-red-500 whitespace-nowrap">{formatCurrency(order.subtotal * (order.discount / 100))}</td>
                            <td className="px-3.5 py-3.5 font-semibold text-blue-600 whitespace-nowrap">{formatCurrency(calculateOrderProfit(order))}</td>
                            <td className="px-3.5 py-3.5">
                                <span className={`px-2 inline-flex text-xs leading-5 font-semibold rounded-full ${
                                    order.paymentMethod === 'Card' ? 'bg-blue-100 text-blue-800' :
                                    order.paymentMethod === 'Cash' ? 'bg-green-100 text-green-800' :
                                    'bg-purple-100 text-purple-800'
                                }`}>
                                    {t(`orders.payment_methods.${order.paymentMethod}`)}
                                </span>
                                {order.benefitPayRef && <div className="text-xs text-gray-500 mt-1">Ref: {order.benefitPayRef}</div>}
                            </td>
                            <td className="px-3 py-3.5 text-center whitespace-nowrap">
                                <select
                                  value={order.status || 'Completed'}
                                  onChange={(e) => handleOrderStatusChange(order, e.target.value as Order['status'])}
                                  className={`px-2.5 py-1 rounded-full text-xs font-bold border outline-none cursor-pointer ${
                                    order.status === 'Completed'
                                      ? 'bg-emerald-100 text-emerald-800 border-emerald-200 dark:bg-emerald-950/50 dark:text-emerald-300 dark:border-emerald-800'
                                      : order.status === 'Shipped'
                                      ? 'bg-blue-100 text-blue-800 border-blue-200 dark:bg-blue-950/50 dark:text-blue-300 dark:border-blue-800'
                                      : order.status === 'Cancelled'
                                      ? 'bg-rose-100 text-rose-800 border-rose-200 dark:bg-rose-950/50 dark:text-rose-300 dark:border-rose-800'
                                      : 'bg-amber-100 text-amber-800 border-amber-200 dark:bg-amber-950/50 dark:text-amber-300 dark:border-amber-800'
                                  }`}
                                >
                                  <option value="Pending">{isAr ? 'قيد التجهيز' : 'Pending'}</option>
                                  <option value="Shipped">{isAr ? 'جاهز للشحن' : 'Shipped'}</option>
                                  <option value="Completed">{isAr ? 'جاهز / مكتمل' : 'Completed'}</option>
                                  <option value="Cancelled">{isAr ? 'ملغي' : 'Cancelled'}</option>
                                </select>
                            </td>
                            <td className="px-6 py-4 whitespace-nowrap text-center">
                                <div className="flex items-center justify-center gap-1.5">
                                    <button 
                                        onClick={() => handleSendOrderReadyAlert(order)} 
                                        className="p-1 px-1.5 text-emerald-600 hover:text-emerald-700 hover:bg-emerald-50 dark:hover:bg-emerald-950/30 rounded-lg transition-colors cursor-pointer"
                                        title={isAr ? 'تنبيه جاهزية الطلب عبر واتساب' : 'WhatsApp Order Ready Alert'}
                                    >
                                        <MessageSquare className="w-4 h-4" />
                                    </button>
                                    {order.status === 'Pending' && (
                                      <button
                                        onClick={() => handleSendOrderPaymentReminder(order)}
                                        className="p-1 px-1.5 text-amber-600 hover:text-amber-700 hover:bg-amber-50 dark:hover:bg-amber-950/30 rounded-lg transition-colors cursor-pointer"
                                        title={isAr ? 'تذكير بالدفعة عبر واتساب' : 'WhatsApp Payment Reminder'}
                                      >
                                        <Bell className="w-4 h-4" />
                                      </button>
                                    )}
                                    <button 
                                        onClick={() => handleDetailsClick(order)} 
                                        className="p-1 px-1.5 text-gray-500 hover:text-primary hover:bg-gray-100 dark:hover:bg-gray-750/50 rounded-lg transition-colors"
                                        title={t('general.details') || 'Details'}
                                    >
                                        <Eye className="w-4 h-4" />
                                    </button>
                                    <button 
                                        onClick={() => handleEditClick(order)} 
                                        className="p-1 px-1.5 text-blue-500 hover:text-blue-700 hover:bg-blue-50 dark:hover:bg-blue-900/30 rounded-lg transition-colors"
                                        title={t('general.edit') || 'Edit'}
                                    >
                                        <Edit className="w-4 h-4" />
                                    </button>
                                    <button 
                                        onClick={() => handlePrintClick(order)} 
                                        className="p-1 px-1.5 text-purple-500 hover:text-purple-700 hover:bg-purple-50 dark:hover:bg-purple-900/30 rounded-lg transition-colors"
                                        title={t('orders.table.print') || 'Print'}
                                    >
                                        <Printer className="w-4 h-4" />
                                    </button>
                                    <button 
                                        onClick={() => handleDeleteOrder(order)} 
                                        className="p-1 px-1.5 text-red-500 hover:text-red-700 hover:bg-red-50 dark:hover:bg-red-900/30 rounded-lg transition-colors"
                                        title={t('general.delete') || 'Delete'}
                                    >
                                        <Trash2 className="w-4 h-4" />
                                    </button>
                                </div>
                            </td>
                        </tr>
                    ))}
                </tbody>
            </table>
        </div>
      </div>
      {isModalOpen && (
        <NewOrderModal 
          onClose={handleModalClose}
          onSave={handleSaveOrUpdate}
          orderToEdit={orderToEdit}
        />
      )}
      {orderToPrint && (
        <PrintOrderModal
            order={orderToPrint}
            onClose={() => setOrderToPrint(null)}
        />
      )}
      {orderToView && (
        <OrderDetailsModal
          order={orderToView}
          onClose={() => setOrderToView(null)}
          onPrint={() => {
            setOrderToPrint(orderToView);
            setOrderToView(null);
          }}
          onEdit={() => {
            handleOpenEditOrderModal(orderToView);
            setOrderToView(null);
          }}
          onDelete={() => {
            handleDeleteOrder(orderToView);
            setOrderToView(null);
          }}
          onWhatsAppReady={() => {
            handleSendOrderReadyAlert(orderToView);
          }}
          isAdminUser={isAdmin()}
        />
      )}
      {orderToDelete && (
        <div className="fixed inset-0 bg-black/60 backdrop-blur-sm flex justify-center items-center z-50 p-4">
          <div className="bg-white dark:bg-gray-800 rounded-xl max-w-md w-full p-6 shadow-2xl border border-gray-150 dark:border-gray-700 animate-in fade-in zoom-in-95 duration-200">
            <h3 className="text-xl font-bold text-gray-900 dark:text-white mb-2 text-left rtl:text-right">
              {t('orders.delete_confirmation_title') || 'Confirm Deletion'}
            </h3>
            <p className="text-sm text-gray-500 dark:text-gray-400 mb-6 text-left rtl:text-right">
              {t('orders.delete_confirmation_desc', { orderNumber: orderToDelete.orderNumber }) || `Are you sure you want to delete order ${orderToDelete.orderNumber}?`}
            </p>
            <div className="flex gap-3 justify-end">
              <button 
                onClick={() => setOrderToDelete(null)}
                className="px-4 py-2 border border-gray-200 dark:border-gray-700 rounded-lg text-sm font-semibold text-gray-700 dark:text-gray-300 hover:bg-gray-50 dark:hover:bg-gray-700/50 transition-colors"
              >
                {t('orders.modal.cancel_button') || 'Cancel'}
              </button>
              <button 
                onClick={async () => {
                  try {
                    await deleteOrder(orderToDelete.id);
                    setOrderToDelete(null);
                  } catch (e: any) {
                    alert(e.message || 'Failed to delete order');
                  }
                }}
                className="px-4 py-2 bg-red-600 hover:bg-red-700 rounded-lg text-sm font-semibold text-white transition-colors h-10 flex items-center shadow-lg shadow-red-500/10"
              >
                {t('general.delete') || 'Delete'}
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};

export default OrdersScreen;
