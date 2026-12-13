import React from 'react';
import type { User } from '@supabase/supabase-js';

type Props = {
    account: User | null;
    lastPreparedAt: string | null;
    hint: string;
    hintId: string;
    placeBelow: boolean;
    onClick: () => void;
};

function accountLabel(user: User) {
    const name = [user.user_metadata?.full_name, user.user_metadata?.name]
        .find((value): value is string => typeof value === 'string' && !!value.trim() && !value.includes('@'));
    const email = user.email?.match(/^([^@])[^@]*@([^@]+)$/u);
    const maskedEmail = email && `${email[1]}•••@${email[2]}`;
    return [name?.trim(), maskedEmail].filter(Boolean).join(' · ') || 'Сохранённый аккаунт';
}

const dateFormat = new Intl.DateTimeFormat('ru-RU', { dateStyle: 'medium', timeStyle: 'short' });

const OfflineEntryButton: React.FC<Props> = ({ account, lastPreparedAt, hint, hintId, placeBelow, onClick }) => {
    const tooltipId = React.useId();
    const [open, setOpen] = React.useState(false);
    React.useEffect(() => {
        if (!open) return;
        const dismiss = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setOpen(false);
        };
        document.addEventListener('keydown', dismiss);
        return () => document.removeEventListener('keydown', dismiss);
    }, [open]);

    const time = lastPreparedAt ? Date.parse(lastPreparedAt) : NaN;
    return (
        <span
            className="inline-flex sm:relative"
            onPointerEnter={event => { if (event.pointerType !== 'touch') setOpen(true); }}
            onPointerLeave={event => {
                if (!event.currentTarget.querySelector(':focus-visible')) setOpen(false);
            }}
        >
            <button
                type="button"
                onClick={onClick}
                onFocus={event => { if (event.currentTarget.matches(':focus-visible')) setOpen(true); }}
                onBlur={() => setOpen(false)}
                aria-describedby={hint ? `${hintId} ${tooltipId}` : tooltipId}
                className="min-h-[44px] rounded-sm font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-offset-4 focus-visible:outline-primary"
            >
                Работать офлайн
            </button>
            <span id={tooltipId} role="tooltip" hidden={!open} className={`absolute left-0 z-10 w-64 max-w-full sm:max-w-none ${placeBelow ? 'top-full pt-1' : 'bottom-full pb-2'}`}>
                <span className="block rounded-lg border border-border bg-surface px-4 py-3 text-left shadow-lg">
                    <span className="block break-words text-sm font-medium text-text-primary">
                        {account ? accountLabel(account) : 'Локальный режим'}
                    </span>
                    <span className="mt-1 block text-xs leading-5 text-text-secondary">
                        {!account ? 'Без ранее подключённого профиля сохранить смету нельзя.'
                            : Number.isFinite(time) ? <>Копия на <time dateTime={lastPreparedAt ?? undefined}>{dateFormat.format(time)}</time></>
                            : hint ? 'Дата полной копии не подтверждена.' : 'Дата копии неизвестна.'}
                    </span>
                </span>
            </span>
        </span>
    );
};

export default OfflineEntryButton;
