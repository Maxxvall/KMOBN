import React from 'react';

type Props = {
    offlineAvailable: boolean;
    hint: string;
    onOfflineMode: () => void;
    onOpenLogin?: () => void;
};

const EntryActions: React.FC<Props> = ({ offlineAvailable, hint, onOfflineMode, onOpenLogin }) => {
    const hintId = React.useId();
    return (
        <div>
            <div className="flex flex-wrap items-center gap-x-5 gap-y-1 sm:gap-x-7">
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
                    <button
                        type="button"
                        onClick={onOfflineMode}
                        aria-describedby={hint ? hintId : undefined}
                        className="min-h-[44px] rounded-sm font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-offset-4 focus-visible:outline-primary"
                    >
                        Работать офлайн
                    </button>
                )}
            </div>
            <p id={hintId} role="status" className="mt-2 text-sm leading-5 text-text-secondary empty:hidden">
                {hint}
            </p>
        </div>
    );
};

export default EntryActions;
