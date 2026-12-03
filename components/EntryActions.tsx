import React from 'react';
import type { User } from '@supabase/supabase-js';
import OfflineEntryButton from './OfflineEntryButton';

type Props = {
    offlineAvailable: boolean;
    account: User | null;
    lastPreparedAt: string | null;
    hint: string;
    onOfflineMode: () => void;
    onOpenLogin?: () => void;
};

const EntryActions: React.FC<Props> = ({ offlineAvailable, account, lastPreparedAt, hint, onOfflineMode, onOpenLogin }) => {
    const hintId = React.useId();
    return (
        <div>
            <div className="relative flex flex-wrap items-center gap-x-5 gap-y-1 sm:gap-x-7">
                {onOpenLogin && (
                    <button
                        type="button"
                        onClick={onOpenLogin}
                        aria-describedby={!offlineAvailable ? hintId : undefined}
                        className="inline-flex min-h-[48px] items-center justify-center rounded-md bg-primary px-8 font-semibold text-white transition-colors hover:bg-primary-hover focus-visible:outline-offset-4 focus-visible:outline-primary"
                    >
                        Войти
                    </button>
                )}
                {offlineAvailable && (
                    <OfflineEntryButton
                        account={account}
                        lastPreparedAt={lastPreparedAt}
                        hint={hint}
                        hintId={hintId}
                        placeBelow={Boolean(onOpenLogin) && !hint}
                        onClick={onOfflineMode}
                    />
                )}
            </div>
            <p id={hintId} role="status" className="mt-2 text-sm leading-5 text-text-secondary empty:hidden">
                {hint}
            </p>
        </div>
    );
};

export default EntryActions;
