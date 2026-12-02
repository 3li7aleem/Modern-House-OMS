import React, { useRef } from 'react';
import { Order } from '../../types';
import { useTranslation } from '../../contexts/LanguageContext';
import { useAppContext } from '../../contexts/AppContext';
import InvoiceTemplate from '../settings/InvoiceTemplate';
import { useSettings } from '../../contexts/SettingsContext';
import { Share2 } from 'lucide-react';
import { buildOrderVerificationUrl } from '../../lib/invoiceCrypto';
import { cleanPhoneForWhatsApp } from '../../lib/whatsappService';
import PrintPortal from '../common/PrintPortal';
import { exportElementToPdf, printDocumentCleanly } from '../../lib/printExportHelper';

interface PrintOrderModalProps {
  order: Order;
  onClose: () => void;
}

const PrintOrderModal: React.FC<PrintOrderModalProps> = ({ order, onClose }) => {
  const { t, language, formatCurrency, formatDate } = useTranslation();
  const { customers, products } = useAppContext();
  const printableContentRef = useRef<HTMLDivElement>(null);
  const { settings } = useSettings();
  const isAr = language === 'ar';
  const customer = customers.find(c => c.id === order.customerId);

  const [isGeneratingPdf, setIsGeneratingPdf] = React.useState(false);

  const handlePrint = () => {
    void printDocumentCleanly();
  };

  const handleWhatsAppShare = () => {
    const phone = cleanPhoneForWhatsApp(customer?.phone || order.customerPhone || '');
    const itemsList = order.items
      .map((item, idx) => {
        const prod = products.find(p => p.id === item.productId);
        const name = prod?.name || `صنف #${idx + 1}`;
        return `• ${name} (x${item.quantity}) - ${formatCurrency(item.price * item.quantity)}`;
      })
      .join('\n');

    const invoiceUrl = buildOrderVerificationUrl(
      order,
      customers,
      products,
      settings.invoiceSettings?.publicServerUrl
    );

    const message = isAr
      ? `مرحباً ${customer?.name || order.customerName || 'عزيزنا العميل'}،\nشكراً لتسوقك وثقتك بـ مودرن هاوس للتجارة!\n\n🧾 *تفاصيل فاتورة المبيعات رقم:* *${order.orderNumber}*\n${itemsList}\n\n💰 *المبلغ الإجمالي:* *${formatCurrency(order.total)}*\n💳 *طريقة الدفع:* ${order.paymentMethod}\n📅 *تاريخ الفاتورة:* ${formatDate(order.date)}\n🔗 *رابط الفاتورة السحابية:* ${invoiceUrl}\n\nنتمنى لك يوماً سعيداً ويسعدنا دائماً خدمتك! 🤍✨`
      : `Hello ${customer?.name || order.customerName || 'Valued Customer'},\nThank you for shopping with Modern House for Trading!\n\n🧾 *Sales Invoice Details #:* *${order.orderNumber}*\n${itemsList}\n\n💰 *Grand Total:* *${formatCurrency(order.total)}*\n💳 *Payment Method:* ${order.paymentMethod}\n📅 *Date:* ${formatDate(order.date)}\n🔗 *Digital Invoice Link:* ${invoiceUrl}\n\nHave a wonderful day and always happy to serve you! 🤍✨`;

    const url = phone ? `https://wa.me/${phone}?text=${encodeURIComponent(message)}` : `https://wa.me/?text=${encodeURIComponent(message)}`;
    window.open(url, '_blank');
  };

  const handleDownloadPdf = async () => {
    const input = printableContentRef.current;
    if (!input) return;
    setIsGeneratingPdf(true);
    try {
      await exportElementToPdf(input, {
        fileName: `invoice-${order.orderNumber}.pdf`,
        title: `Invoice-${order.orderNumber}`,
        direction: isAr ? 'rtl' : 'ltr'
      });
    } catch (err) {
      console.error('PDF Generation Error:', err);
    } finally {
      setIsGeneratingPdf(false);
    }
  };

  return (
    <>
      <PrintPortal>
        <div className="w-full max-w-[210mm] mx-auto bg-white">
          <InvoiceTemplate order={order} settings={settings} />
        </div>
      </PrintPortal>

      <div
        id="print-modal-backdrop"
        className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex justify-center items-center p-4 no-print"
        onClick={onClose}
        aria-modal="true"
        role="dialog"
      >
        <div
          id="print-modal-dialog"
          className="bg-card rounded-2xl shadow-2xl w-full max-w-[920px] dark:bg-dark-card flex flex-col max-h-[92vh] overflow-hidden border border-border dark:border-dark-border"
          onClick={e => e.stopPropagation()}
        >
          <div className="p-5 border-b border-border dark:border-dark-border no-print flex justify-between items-center flex-shrink-0">
            <h3 className="text-xl font-semibold text-text-primary dark:text-dark-text-primary">
              {t('orders.print_modal.title')}
            </h3>
            <button
              type="button"
              className="text-gray-400 bg-transparent hover:bg-gray-200 hover:text-gray-900 rounded-lg text-sm p-1.5 ms-auto inline-flex items-center dark:hover:bg-gray-600 dark:hover:text-white"
              onClick={onClose}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd"></path></svg>
            </button>
          </div>

          <div className="overflow-y-auto bg-slate-100/90 dark:bg-slate-950/70 p-4 sm:p-6" id="printable-invoice-wrapper">
            <div ref={printableContentRef} id="printable-invoice" className="w-full max-w-[210mm] mx-auto bg-white shadow-lg">
              <InvoiceTemplate order={order} settings={settings} />
            </div>
          </div>

          <div className="flex items-center justify-end p-5 border-t border-border rounded-b dark:border-dark-border space-x-2 rtl:space-x-reverse no-print flex-shrink-0">
            <button onClick={onClose} type="button" className="text-gray-500 bg-white hover:bg-gray-100 focus:ring-4 focus:outline-none focus:ring-primary-focus rounded-lg border border-gray-200 text-sm font-medium px-5 py-2.5 hover:text-gray-900 focus:z-10 dark:bg-gray-700 dark:text-gray-300 dark:border-gray-500 dark:hover:text-white dark:hover:bg-gray-600">
              {t('orders.print_modal.close_button')}
            </button>

            <button
              onClick={handleWhatsAppShare}
              type="button"
              className="inline-flex items-center gap-2 text-white bg-emerald-600 hover:bg-emerald-700 focus:ring-4 focus:outline-none focus:ring-emerald-300 font-semibold rounded-lg text-sm px-4 py-2.5 text-center shadow-sm transition"
              title={isAr ? 'مشاركة عبر واتساب' : 'Share via WhatsApp'}
            >
              <Share2 className="w-4 h-4" />
              <span>{isAr ? 'واتساب' : 'WhatsApp'}</span>
            </button>

            <button
              disabled={isGeneratingPdf}
              onClick={handleDownloadPdf}
              type="button"
              className={`text-white bg-amber-600 hover:bg-amber-700 focus:ring-4 focus:outline-none focus:ring-amber-300 font-medium rounded-lg text-sm px-5 py-2.5 text-center shadow-sm transition ${isGeneratingPdf ? 'opacity-70 cursor-not-allowed' : ''}`}
            >
              {isGeneratingPdf ? (isAr ? 'جاري إنشاء PDF...' : 'Generating PDF...') : t('orders.print_modal.download_pdf_button')}
            </button>
            <button
              onClick={handlePrint}
              type="button"
              className="text-white bg-primary hover:bg-primary-hover focus:ring-4 focus:outline-none focus:ring-primary-focus font-medium rounded-lg text-sm px-5 py-2.5 text-center"
            >
              {t('orders.print_modal.print_button')}
            </button>
          </div>
        </div>
      </div>
    </>
  );
};

export default PrintOrderModal;
