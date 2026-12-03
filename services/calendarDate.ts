// A timestamp denotes an instant. Older estimates store a calendar day without a time zone.
export const parseCalendarDate = (value: string): Date =>
    new Date(/^\d{4}-\d{2}-\d{2}$/.test(value) ? `${value}T00:00:00` : value);

export const localDayKey = (input: string | Date): string => {
    const date = input instanceof Date ? input : parseCalendarDate(input);
    if (Number.isNaN(date.getTime())) return '';
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    return `${date.getFullYear()}-${month}-${day}`;
};

export const formatLocalDateRu = (value: string): string => {
    const date = parseCalendarDate(value);
    return Number.isNaN(date.getTime()) ? value : date.toLocaleDateString('ru-RU');
};
