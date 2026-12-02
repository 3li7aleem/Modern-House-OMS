import React, { useRef } from 'react';
import { Delivery } from '../../types';
import { useTranslation } from '../../contexts/LanguageContext';
import { useSettings } from '../../contexts/SettingsContext';
import DeliveryNoteTemplate from '../settings/DeliveryNoteTemplate';
import PrintPortal from '../common/PrintPortal';
import { exportElementToPdf, printDocumentCleanly } from '../../lib/printExportHelper';

interface PrintDeliveryNoteModalProps {
  delivery: Delivery;
  onClose: () => void;
}

const PrintDeliveryNoteModal: React.FC<PrintDeliveryNoteModalProps> = ({ delivery, onClose }) => {
  const { t, language } = useTranslation();
  const { settings } = useSettings();
  const printableContentRef = useRef<HTMLDivElement>(null);

  const [isGeneratingPdf, setIsGeneratingPdf] = React.useState(false);

  const handlePrint = () => {
    void printDocumentCleanly(printableContentRef.current);
  };

  const handleDownloadPdf = async () => {
    const input = printableContentRef.current;
    if (!input) return;
    setIsGeneratingPdf(true);
    try {
      await exportElementToPdf(input, {
        fileName: `delivery-note-${delivery.id}.pdf`,
        title: `DeliveryNote-${delivery.id}`,
        direction: language === 'ar' ? 'rtl' : 'ltr'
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
          <DeliveryNoteTemplate delivery={delivery} settings={settings} />
        </div>
      </PrintPortal>
      <div
        id="print-modal-backdrop"
        className="fixed inset-0 bg-black/60 backdrop-blur-xs z-50 flex justify-center items-center p-4 no-print"
        onClick={onClose}
        aria-modal="true"
        role="dialog"
      >
        <div id="print-modal-dialog" className="bg-card rounded-lg shadow-xl w-full max-w-2xl dark:bg-dark-card flex flex-col max-h-[90vh]" onClick={e => e.stopPropagation()}>
          <div className="p-5 border-b rounded-t dark:border-dark-border no-print flex justify-between items-center flex-shrink-0">
            <h3 className="text-xl font-semibold text-text-primary dark:text-dark-text-primary">
              {t('delivery.print_modal.title')}
            </h3>
            <button
              type="button"
              className="text-gray-400 bg-transparent hover:bg-gray-200 hover:text-gray-900 rounded-lg text-sm p-1.5 ms-auto inline-flex items-center dark:hover:bg-gray-600 dark:hover:text-white"
              onClick={onClose}
            >
              <svg xmlns="http://www.w3.org/2000/svg" className="w-5 h-5" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M4.293 4.293a1 1 0 011.414 0L10 8.586l4.293-4.293a1 1 0 111.414 1.414L11.414 10l4.293 4.293a1 1 0 01-1.414 1.414L10 11.414l-4.293 4.293a1 1 0 01-1.414-1.414L8.586 10 4.293 5.707a1 1 0 010-1.414z" clipRule="evenodd"></path></svg>
            </button>
          </div>

          <div className="overflow-y-auto" id="printable-delivery-wrapper">
            <div ref={printableContentRef} id="printable-delivery">
              <DeliveryNoteTemplate delivery={delivery} settings={settings} />
            </div>
          </div>

          <div className="flex items-center justify-end p-5 border-t border-border rounded-b dark:border-dark-border space-x-2 rtl:space-x-reverse no-print flex-shrink-0">
            <button onClick={onClose} type="button" className="text-gray-500 bg-white hover:bg-gray-100 focus:ring-4 focus:outline-none focus:ring-primary-focus rounded-lg border border-gray-200 text-sm font-medium px-5 py-2.5 hover:text-gray-900 focus:z-10 dark:bg-gray-700 dark:text-gray-300 dark:border-gray-500 dark:hover:text-white dark:hover:bg-gray-600">{t('orders.print_modal.close_button')}</button>
            <button disabled={isGeneratingPdf} onClick={handleDownloadPdf} type="button" className={`text-white bg-amber-600 hover:bg-amber-700 focus:ring-4 focus:outline-none focus:ring-amber-300 font-medium rounded-lg text-sm px-5 py-2.5 text-center ${isGeneratingPdf ? 'opacity-70 cursor-not-allowed' : ''}`}>
              {isGeneratingPdf ? (t('language') === 'ar' ? 'جاري إنشاء PDF...' : 'Generating PDF...') : t('delivery.print_modal.download_pdf_button')}
            </button>
            <button onClick={handlePrint} type="button" className="text-white bg-primary hover:bg-primary-hover focus:ring-4 focus:outline-none focus:ring-primary-focus font-medium rounded-lg text-sm px-5 py-2.5 text-center">{t('orders.print_modal.print_button')}</button>
          </div>
        </div>
      </div>
    </>
  );
};

export default PrintDeliveryNoteModal;
