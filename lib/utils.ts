


export const formatCurrency = (amount: number | null | undefined, language: 'en' | 'ar' = 'ar') => {
    const num = (typeof amount === 'number' && !isNaN(amount) && isFinite(amount)) ? amount : 0;
    const formatted = new Intl.NumberFormat('en-US', {
        minimumFractionDigits: 3,
        maximumFractionDigits: 3,
    }).format(num);
    return language === 'ar' ? `${formatted} د.ب` : `${formatted} BD`;
};

export const formatNumber = (
    value: number | null | undefined,
    language: 'en' | 'ar' = 'ar',
    options?: Intl.NumberFormatOptions
) => {
    const num = (typeof value === 'number' && !isNaN(value) && isFinite(value)) ? value : 0;
    const locale = language === 'ar' ? 'ar-BH-u-nu-latn' : 'en-US';
    return new Intl.NumberFormat(locale, options).format(num);
};

export const formatDate = (dateString: string, language: 'en' | 'ar') => {
    const locale = language === 'ar' ? 'ar-BH' : 'en-GB';
    return new Date(dateString).toLocaleDateString(locale, {
        day: '2-digit',
        month: 'short',
        year: 'numeric'
    });
};

export const formatTime = (dateString: string, language: 'en' | 'ar') => {
    const locale = language === 'ar' ? 'ar-BH' : 'en-US';
    return new Date(dateString).toLocaleTimeString(locale, {
        hour: '2-digit',
        minute: '2-digit',
        hour12: true
    });
};
