import React, { useState, useEffect } from 'react';
import { Order } from '../../types';
import { useTranslation } from '../../contexts/LanguageContext';
import { useAppContext } from '../../contexts/AppContext';
import { useSettings } from '../../contexts/SettingsContext';
import { StorageImage } from '../StorageImage';
import { buildOrderVerificationUrl } from '../../lib/invoiceCrypto';
import { generateBrandedQrDataUrl } from '../../lib/qrWithLogo';

interface InvoiceTemplateProps {
  order: Order;
  settings: ReturnType<typeof useSettings>['settings'];
}

const OfficialMhLogoSvg: React.FC = () => (
  <svg width="64" height="58" viewBox="0 0 400 360" xmlns="http://www.w3.org/2000/svg" className="h-14 w-auto">
    <polygon points="200,30 70,250 200,250" fill="#dfb175" stroke="#dfb175" strokeWidth="1" />
    <polygon points="200,30 200,250 330,250" fill="#bc955d" stroke="#bc955d" strokeWidth="1" />
    <line x1="200" y1="30" x2="200" y2="250" stroke="#a47d47" strokeWidth="2" opacity="0.2" />
    <polygon points="70,251 200,251 330,251 200,254" fill="#3e2d14" opacity="0.3" />
    <g>
      <path d="M 132,215 L 132,142 L 158,170 L 184,142 L 184,215 L 172,215 L 172,168 L 158,182 L 144,168 L 144,215 Z" fill="#ffffff" stroke="#111111" strokeWidth="5" strokeLinejoin="miter" />
      <path d="M 196,215 L 196,155 L 210,135 L 224,155 L 224,185 L 238,185 L 238,142 L 250,142 L 250,215 L 238,215 L 238,197 L 224,197 L 224,215 Z" fill="#ffffff" stroke="#111111" strokeWidth="5" strokeLinejoin="miter" />
      <rect x="203" y="160" width="14" height="14" fill="#ffffff" stroke="#111111" strokeWidth="2.5" />
      <line x1="210" y1="160" x2="210" y2="174" stroke="#111111" strokeWidth="1.5" />
      <line x1="203" y1="167" x2="217" y2="167" stroke="#111111" strokeWidth="1.5" />
    </g>
  </svg>
);

const OfficialBlueStampSvg: React.FC<{ crNumber?: string }> = ({ crNumber = '147987-2' }) => (
  <svg
    width="108"
    height="108"
    viewBox="0 0 220 220"
    className="w-26 h-26 mx-auto opacity-95 select-none"
    aria-label="Modern House Official Stamp"
  >
    <defs>
      <path id="mhTopArc" d="M 48,110 A 62,62 0 1,1 172,110" />
      <path id="mhBottomArc" d="M 42,112 A 68,68 0 0,0 178,112" />
    </defs>
    <g transform="rotate(-6 110 110)">
      <circle cx="110" cy="110" r="84" fill="none" stroke="#1D4ED8" strokeWidth="3.2" />
      <circle cx="110" cy="110" r="78" fill="none" stroke="#1D4ED8" strokeWidth="1.2" />
      <circle cx="110" cy="110" r="46" fill="none" stroke="#1D4ED8" strokeWidth="1.6" />
      <text fill="#1D4ED8" fontSize="14.5" fontWeight="800" fontFamily="Cairo, sans-serif">
        <textPath href="#mhTopArc" startOffset="50%" textAnchor="middle">
          مودرن هاوس للتجارة
        </textPath>
      </text>
      <text fill="#1D4ED8" fontSize="9.5" fontWeight="800" fontFamily="Plus Jakarta Sans, Arial, sans-serif">
        <textPath href="#mhBottomArc" startOffset="50%" textAnchor="middle">
          MODERN HOUSE FOR TRADING
        </textPath>
      </text>
      <text x="38" y="114" fill="#1D4ED8" fontSize="12" textAnchor="middle">★</text>
      <text x="182" y="114" fill="#1D4ED8" fontSize="12" textAnchor="middle">★</text>
      <text x="110" y="99" fill="#1D4ED8" fontSize="10" fontWeight="800" textAnchor="middle" fontFamily="Arial, sans-serif">
        C.R.{crNumber}
      </text>
      <text x="110" y="115" fill="#1D4ED8" fontSize="9.8" fontWeight="700" textAnchor="middle" fontFamily="Arial, sans-serif">
        Kingdom of
      </text>
      <text x="110" y="128" fill="#1D4ED8" fontSize="9.8" fontWeight="700" textAnchor="middle" fontFamily="Arial, sans-serif">
        Bahrain
      </text>
    </g>
  </svg>
);

const InvoiceTemplate: React.FC<InvoiceTemplateProps> = ({ order, settings }) => {
  const { t, language, formatCurrency, formatNumber, formatDate, formatTime } = useTranslation();
  const { customers, products, employees } = useAppContext();

  const customer = customers.find(c => c.id === order.customerId);
  const salesperson = employees.find(e => e.id === order.employeeId);
  const isAr = language === 'ar';

  const { invoiceSettings, logoUrl, footerText } = settings;

  const {
    companyNameAr = 'مودرن هاوس للتجارة',
    companyNameEn = 'Modern House for Trading',
    crNumber = '147987-2',
    vatNumber = '',
    phone = '7790 5477 - 3596 5477',
    address = 'Building 410 Road 306 Block 1203 Hamad Town Sooq Waqif',
    email = 'Modernhouse4trading@gmail.com',
    instagram = 'Modern_House_bh',
    showProductImage = true,
    showWarranty = true,
    showSalesperson = true,
    showDiscount = true,
    showStampSignature = true,
    showQrCode = true,
    publicServerUrl,
    footerNote,
  } = (invoiceSettings as any) || {};

  const vatPercent = order.items[0]?.vatPercent || 10;
  const vatAmount = order.items.reduce((sum, item) => sum + (item.vatAmount || 0), 0);
  const [qrCodeUrl, setQrCodeUrl] = useState<string>('');
  const [verificationUrl, setVerificationUrl] = useState<string>('');

  useEffect(() => {
    const invoiceUrl = buildOrderVerificationUrl(
      order,
      customers,
      products,
      publicServerUrl
    );
    setVerificationUrl(invoiceUrl);

    generateBrandedQrDataUrl(invoiceUrl, {
      logoUrl: logoUrl || undefined,
      size: 420,
      margin: 3,
      darkColor: '#0A222D',
      borderColor: '#cbd5e1',
      includeLogo: true
    })
      .then(setQrCodeUrl)
      .catch(() => {});
  }, [order, publicServerUrl, products, customers, logoUrl]);

  const phoneParts = String(phone || '77905477 - 35965477')
    .split(/[-•,/]+/)
    .map(p => p.trim())
    .filter(Boolean);
  const telNumber = phoneParts[0]?.startsWith('+') ? phoneParts[0] : `+973 ${phoneParts[0] || '7790 5477'}`;
  const waNumber = phoneParts[1]
    ? (phoneParts[1].startsWith('+') ? phoneParts[1] : `+973 ${phoneParts[1]}`)
    : '+973 3596 5477';

  return (
    <div
      dir={isAr ? 'rtl' : 'ltr'}
      className="w-full max-w-[210mm] min-h-[268mm] print:w-full print:max-w-none print:min-h-[268mm] mx-auto bg-white text-slate-900 font-sans flex flex-col justify-between select-none box-border border border-slate-200 print:border-none"
      style={{ direction: isAr ? 'rtl' : 'ltr', letterSpacing: '0px' }}
    >
      {/* Official Modern House Letterhead Banner */}
      <div>
        <div
          dir="ltr"
          className="bg-[#0A222D] text-white px-6 py-3.5 flex items-center justify-between gap-4 border-b-[3px] border-[#C89B54]"
        >
          {/* Left Logo Badge matching official letterhead */}
          <div className="flex flex-col items-center shrink-0 min-w-[92px]">
            {logoUrl && !logoUrl.startsWith('data:image/svg+xml') ? (
              <img src={logoUrl} alt="Modern House Logo" className="h-14 w-auto object-contain" />
            ) : (
              <OfficialMhLogoSvg />
            )}
            <span className="text-[10px] font-bold text-slate-100 mt-0.5 leading-none">
              Modern House
            </span>
          </div>

          {/* Right Bilingual Brand Title matching official letterhead */}
          <div className="flex-1 flex flex-col items-center text-center leading-tight">
            <div className="flex flex-col items-end">
              <div className="text-[26px] sm:text-[30px] font-black text-white leading-none">
                {companyNameEn.replace(/\s*for trading$/i, '') || 'Modern House'}
              </div>
              <div className="text-[11px] font-bold text-slate-200 mt-0.5 leading-none">
                For Trading
              </div>
            </div>
            <div
              dir="rtl"
              className="mt-1.5 flex items-baseline gap-2"
              style={{ letterSpacing: '0px' }}
            >
              <span className="text-[22px] sm:text-[26px] font-black text-white leading-tight">
                {companyNameAr || 'مودرن هاوس للتجارة'}
              </span>
            </div>
          </div>
        </div>

        {/* Body Content Container */}
        <div className="px-6 py-4 space-y-4">
          {/* Sub-Header Invoice Title & Metadata Strip */}
          <div className="flex flex-wrap justify-between items-center gap-4 pb-3 border-b border-slate-200">
            <div className="flex items-center gap-3">
              <div className="px-4 py-1.5 rounded-lg bg-[#0A222D] text-white font-bold text-sm">
                {isAr ? 'فاتورة مبيعات' : 'SALES INVOICE'}
              </div>
              <div className="text-xs text-slate-600">
                <span className="font-bold text-slate-800">{isAr ? 'رقم الفاتورة:' : 'Invoice No:'}</span>{' '}
                <span dir="ltr" className="inline-block font-mono font-black text-sm text-[#0A222D]">
                  {order.orderNumber}
                </span>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 text-xs text-slate-600">
              <div>
                <span className="font-bold text-slate-700">{isAr ? 'التاريخ: ' : 'Date: '}</span>
                <span>{formatDate(order.date)}</span>
              </div>
              <div>
                <span className="font-bold text-slate-700">{isAr ? 'الوقت: ' : 'Time: '}</span>
                <span>{formatTime(order.date)}</span>
              </div>
              {showSalesperson && salesperson && (
                <div>
                  <span className="font-bold text-slate-700">{isAr ? 'البائع: ' : 'Salesperson: '}</span>
                  <span>{salesperson.name}</span>
                </div>
              )}
              {vatNumber ? (
                <div>
                  <span className="font-bold text-slate-700">{isAr ? 'الرقم الضريبي: ' : 'VAT: '}</span>
                  <span dir="ltr" className="inline-block font-mono">{vatNumber}</span>
                </div>
              ) : null}
            </div>
          </div>

          {/* Bill To & Payment Info Card */}
          <div className="grid grid-cols-2 gap-4 bg-slate-50 p-3.5 rounded-xl border border-slate-200 text-xs">
            <div className="space-y-0.5">
              <span className="text-[11px] font-bold text-slate-500 block mb-1">
                {isAr ? 'بيانات العميل (فاتورة إلى)' : 'Billed To (Customer)'}
              </span>
              <p className="font-bold text-sm text-slate-900">
                {customer?.name || order.customerName || t('general.not_applicable')}
              </p>
              {(customer?.phone || order.customerPhone) && (
                <p className="text-slate-600">
                  <span>{isAr ? 'الهاتف: ' : 'Phone: '}</span>
                  <span dir="ltr" className="inline-block font-mono font-semibold">
                    {customer?.phone || order.customerPhone}
                  </span>
                </p>
              )}
              {customer?.address && (
                <p className="text-slate-600">
                  <span>{isAr ? 'العنوان: ' : 'Address: '}</span>
                  <span>{customer.address}</span>
                </p>
              )}
            </div>

            <div className="space-y-0.5 text-end">
              <span className="text-[11px] font-bold text-slate-500 block mb-1">
                {isAr ? 'طريقة السداد' : 'Payment Information'}
              </span>
              <p>
                <span className="font-bold text-slate-700">{isAr ? 'طريقة الدفع: ' : 'Method: '}</span>
                <span className="font-semibold text-slate-900">
                  {t(`orders.payment_methods.${order.paymentMethod}`)}
                </span>
              </p>
              {order.benefitPayRef && (
                <p>
                  <span className="font-bold text-slate-700">{isAr ? 'مرجع بنفت: ' : 'Benefit Ref: '}</span>
                  <span dir="ltr" className="inline-block font-mono">{order.benefitPayRef}</span>
                </p>
              )}
              <p>
                <span className="font-bold text-slate-700">{isAr ? 'الحالة: ' : 'Status: '}</span>
                <span className="text-emerald-700 font-bold">
                  {isAr ? 'مدفوعة بالكامل' : 'Paid in Full'}
                </span>
              </p>
            </div>
          </div>

          {/* Items Table */}
          <div className="overflow-hidden rounded-xl border border-slate-200">
            <table className="w-full text-xs text-start border-collapse">
              <thead>
                <tr className="bg-[#0A222D] text-white">
                  <th className="px-2.5 py-2.5 w-9 text-center">#</th>
                  {showProductImage !== false && (
                    <th className="px-2.5 py-2.5 w-14 text-center">{isAr ? 'الصورة' : 'Image'}</th>
                  )}
                  <th className="px-3 py-2.5">{isAr ? 'الصنف / الوصف' : 'Item Description'}</th>
                  {showWarranty && (
                    <th className="px-2.5 py-2.5 text-center w-24">{isAr ? 'الضمان' : 'Warranty'}</th>
                  )}
                  <th className="px-2.5 py-2.5 text-center w-16">{isAr ? 'الكمية' : 'Qty'}</th>
                  <th className="px-2.5 py-2.5 text-end w-24">{isAr ? 'السعر' : 'Price'}</th>
                  <th className="px-3 py-2.5 text-end w-28">{isAr ? 'الإجمالي' : 'Total'}</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {order.items.map((item, index) => {
                  const product = products.find(p => p.id === item.productId);
                  const productImgUrl = product?.imageUrl || (item as any).imageUrl;
                  return (
                    <tr key={index} className="bg-white">
                      <td className="px-2.5 py-2.5 text-center text-slate-500 font-semibold">
                        {formatNumber(index + 1)}
                      </td>
                      {showProductImage !== false && (
                        <td className="px-2.5 py-2 text-center">
                          <StorageImage
                            src={productImgUrl}
                            alt={product?.name || item.name || 'Product'}
                            className="w-10 h-10 rounded-lg object-cover mx-auto border border-slate-200 bg-slate-50"
                            crossOrigin="anonymous"
                          />
                        </td>
                      )}
                      <td className="px-3 py-2.5 font-semibold text-slate-900">
                        <div>{product?.name || item.name || 'N/A'}</div>
                        <div dir="ltr" className="flex flex-wrap items-center gap-2 text-[10px] text-slate-500 font-mono mt-0.5 justify-end rtl:justify-end">
                          {product?.sku && <span>SKU: {product.sku}</span>}
                          {item.serialNumber && (
                            <span className="text-slate-700 font-bold bg-slate-100 px-1.5 py-0.5 rounded">
                              S/N: {item.serialNumber}
                            </span>
                          )}
                        </div>
                      </td>
                      {showWarranty && (
                        <td className="px-2.5 py-2.5 text-center text-slate-600">
                          {product?.warrantyMonths ? (
                            <div className="space-y-0.5">
                              <div className="font-semibold">
                                {`${formatNumber(product.warrantyMonths)} ${t('orders.print_modal.months')}`}
                              </div>
                              {(item.warrantyEndDate || order.date) && (
                                <div dir="ltr" className="text-[10px] font-mono text-slate-500">
                                  {item.warrantyEndDate || (() => {
                                    const d = new Date(order.date);
                                    if (Number.isNaN(d.getTime())) return '';
                                    d.setMonth(d.getMonth() + (product.warrantyMonths || 0));
                                    return d.toISOString().slice(0, 10);
                                  })()}
                                </div>
                              )}
                            </div>
                          ) : '-'}
                        </td>
                      )}
                      <td className="px-2.5 py-2.5 text-center font-bold text-slate-800">
                        {formatNumber(item.quantity)}
                      </td>
                      <td className="px-2.5 py-2.5 text-end font-semibold">
                        {formatCurrency(item.price)}
                      </td>
                      <td className="px-3 py-2.5 text-end font-bold text-slate-900">
                        {formatCurrency(item.price * item.quantity)}
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>

          {/* Summary, Verification QR & Totals */}
          <div className="flex justify-between items-stretch gap-5 pt-1">
            {showQrCode !== false ? (
              <div className="flex items-center gap-3 bg-slate-50 p-3 rounded-xl border border-slate-200 flex-1 max-w-[360px]">
                {qrCodeUrl ? (
                  <img
                    src={qrCodeUrl}
                    alt="Tax Verification QR"
                    className="w-24 h-24 rounded-lg border border-slate-200 bg-white p-1 shrink-0 object-contain"
                  />
                ) : (
                  <div className="w-24 h-24 bg-slate-200 rounded-lg shrink-0" />
                )}
                <div className="text-[11px] text-slate-600 space-y-1 min-w-0">
                  <p className="font-bold text-slate-800">
                    {isAr ? 'امسح الرمز لعرض الفاتورة السحابية' : 'Scan for Cloud Verified Invoice'}
                  </p>
                  <p className="text-slate-500">
                    {isAr ? 'امسح بكاميرا الجوال لعرض الفاتورة الموثقة.' : 'Scan with phone camera to view verified invoice.'}
                  </p>
                  {verificationUrl && (
                    <a
                      href={verificationUrl}
                      target="_blank"
                      rel="noreferrer"
                      dir="ltr"
                      className="inline-block text-[10px] font-mono font-bold text-[#0A222D] hover:underline break-all"
                    >
                      {verificationUrl.replace(/^https?:\/\//, '')}
                    </a>
                  )}
                </div>
              </div>
            ) : (
              <div />
            )}

            <div className="w-68 min-w-[240px] text-xs space-y-1.5 bg-slate-50 p-3.5 rounded-xl border border-slate-200 flex flex-col justify-center">
              <div className="flex justify-between py-0.5">
                <span className="text-slate-600">{t('orders.print_modal.subtotal')}:</span>
                <span className="font-semibold">{formatCurrency(order.subtotal)}</span>
              </div>
              {showDiscount && order.discount > 0 && (
                <div className="flex justify-between py-0.5 text-rose-600">
                  <span>
                    {t('orders.print_modal.discount')} ({formatNumber(order.discount)}%):
                  </span>
                  <span>- {formatCurrency(order.subtotal * (order.discount / 100))}</span>
                </div>
              )}
              {vatAmount > 0 && (
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-600">
                    {t('orders.print_modal.vat') || 'VAT'} ({formatNumber(vatPercent)}%):
                  </span>
                  <span className="font-semibold">{formatCurrency(vatAmount)}</span>
                </div>
              )}
              {order.deliveryFee !== undefined && order.deliveryFee > 0 && (
                <div className="flex justify-between py-0.5">
                  <span className="text-slate-600">{t('orders.print_modal.delivery_fee')}:</span>
                  <span className="font-semibold">{formatCurrency(order.deliveryFee)}</span>
                </div>
              )}
              <div className="flex justify-between pt-2 border-t-2 border-[#0A222D] font-black text-sm text-slate-900">
                <span>{t('orders.print_modal.grand_total')}:</span>
                <span className="text-[#0A222D]">{formatCurrency(order.total)}</span>
              </div>
            </div>
          </div>

          {/* Official Signatures & Company Blue Circular Stamp */}
          {showStampSignature !== false && (
            <div className="grid grid-cols-2 gap-6 pt-3 border-t border-slate-200 text-xs text-center items-end">
              <div className="pb-2">
                <p className="font-semibold text-slate-700 mb-10">
                  {isAr ? 'توقيع المستلم / العميل' : 'Customer Acceptance Signature'}
                </p>
                <div className="w-44 mx-auto border-b border-dashed border-slate-400" />
              </div>
              <div>
                <p className="font-semibold text-slate-700 mb-1">
                  {isAr ? 'ختم وتوقيع الشركة المعتمد' : 'Authorized Stamp & Signature'}
                </p>
                <OfficialBlueStampSvg crNumber={crNumber} />
              </div>
            </div>
          )}
        </div>
      </div>

      {/* Bottom Official Letterhead Footer */}
      <div className="mt-auto">
        <div className="text-center text-[10.5px] text-slate-500 px-6 pb-2">
          <span>
            {footerNote || footerText || (isAr ? 'البضاعة المباعة تخضع لشروط الضمان المعتمدة. يُرجى الاحتفاظ بالفاتورة الأصلية.' : 'Goods sold are subject to authorized warranty terms. Please keep the original invoice.')}
          </span>
        </div>

        {/* Official Dark Teal-Navy Info Bar */}
        <div
          dir="ltr"
          className="bg-[#0A222D] text-white px-6 py-2 text-[11px] font-medium flex flex-wrap justify-between items-center gap-2"
        >
          <span>Email: {email}</span>
          <span>{address}</span>
        </div>

        {/* Official Cream Contact Pills Bar */}
        <div
          dir="ltr"
          className="bg-[#FAF1EC] border-t border-[#E6CFC3] px-4 py-2 grid grid-cols-2 sm:grid-cols-4 gap-2 text-[10.5px] font-bold text-slate-900"
        >
          <div className="bg-white border border-slate-300 rounded-full px-2.5 py-1 flex items-center justify-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-emerald-600 text-white inline-flex items-center justify-center shrink-0">
              <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M6.62 10.79a15.05 15.05 0 006.59 6.59l2.2-2.2a1 1 0 011.01-.24c1.12.37 2.33.57 3.58.57a1 1 0 011 1V20a1 1 0 01-1 1C10.07 21 3 13.93 3 5a1 1 0 011-1h3.5a1 1 0 011 1c0 1.25.2 2.46.57 3.58a1 1 0 01-.25 1.01l-2.2 2.2z" />
              </svg>
            </span>
            <span className="font-mono">{telNumber}</span>
          </div>
          <div className="bg-white border border-slate-300 rounded-full px-2.5 py-1 flex items-center justify-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-emerald-500 text-white inline-flex items-center justify-center shrink-0">
              <svg width="9" height="9" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <path d="M12 2a10 10 0 00-8.66 15l-1.3 4.75 4.88-1.28A10 10 0 1012 2zm4.85 13.73c-.2.57-1.18 1.08-1.63 1.15-.43.06-.97.09-1.57-.1-.36-.12-.83-.27-1.42-.53-2.5-1.08-4.13-3.61-4.26-3.78-.12-.17-1.01-1.35-1.01-2.57 0-1.22.64-1.82.87-2.07.22-.25.49-.31.65-.31h.47c.15 0 .35-.06.55.42.2.49.7 1.7.76 1.82.06.13.1.28.02.45-.08.17-.12.28-.24.43-.12.14-.26.32-.37.43-.12.12-.25.25-.11.49.14.24.64 1.05 1.37 1.7.94.84 1.74 1.1 1.98 1.22.24.12.39.1.53-.06.15-.17.61-.71.77-.95.16-.24.33-.2.55-.12.23.08 1.44.68 1.69.8.24.12.4.18.46.29.06.1.06.6-.14 1.17z" />
              </svg>
            </span>
            <span className="font-mono">{waNumber}</span>
          </div>
          <div className="bg-white border border-slate-300 rounded-full px-2.5 py-1 flex items-center justify-center gap-1.5">
            <span className="w-4 h-4 rounded-full bg-rose-500 text-white inline-flex items-center justify-center shrink-0">
              <svg width="9" height="9" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2.3" aria-hidden="true">
                <rect x="3" y="3" width="18" height="18" rx="5" />
                <circle cx="12" cy="12" r="4" />
                <circle cx="17.5" cy="6.5" r="1.2" fill="currentColor" stroke="none" />
              </svg>
            </span>
            <span>{instagram}</span>
          </div>
          <div className="bg-white border border-rose-300 rounded-full px-2.5 py-1 flex items-center justify-center text-rose-700 font-extrabold">
            <span>CR: {crNumber}</span>
          </div>
        </div>
      </div>
    </div>
  );
};

export default InvoiceTemplate;
