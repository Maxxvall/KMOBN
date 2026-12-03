import React from 'react';
import { motion } from 'motion/react';
import { IconYoutube } from '@devigner-ui/icons';

import frameDrawing from '../assets/landing-frame.png';

type LandingPageProps = {
    onOpenLogin: () => void;
    onOfflineMode?: () => void;
};

// Брендовых иконок VK и Telegram в @devigner-ui/icons@3.6.0 нет — глифы остаются
// inline; YouTube заменён на IconYoutube из пакета (R01.1).
const VkGlyph: React.FC = () => (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path fill="currentColor" d="M12 0C5.373 0 0 5.373 0 12c0 6.627 5.373 12 12 12s12-5.373 12-12C24 5.373 18.627 0 12 0zm4.406 16.5c-.145.395-.52.649-.951.649-.844 0-1.628-.205-2.38-.614-.748-.406-1.182-.72-1.58-1.03-.31-.24-.488-.317-.66-.317-.092 0-.172.06-.172.317v1.4c0 .38-.177.556-.487.556h-.888c-.384 0-.6-.227-.6-.63V8.6c0-.384.14-.544.467-.544h1.107c.28 0 .397.097.462.33.274.9.97 1.66 1.756 2.076.344.2.528.244.658.244.071 0 .163-.03.163-.316V8.6c0-.384.129-.546.46-.546h1.06c.357 0 .495.172.35.493-.96 2.35-1.99 3.7-3.18 4.56.61.084 1.4.08 2.03-.08.6-.16 1.06-.43 1.42-.8.25-.25.47-.33.66-.33.086 0 .18.03.18.31v1.37c0 .37-.13.67-.33.98z" />
    </svg>
);

const TelegramGlyph: React.FC = () => (
    <svg width="18" height="18" viewBox="0 0 24 24" aria-hidden="true" focusable="false">
        <path fill="currentColor" d="M21.6 3.4c-.2-.8-.9-1.2-1.6-.9L3.4 10.1c-.7.3-.7 1.2.1 1.5l4.5 1.4 1.4 4.5c.3.8 1.1 1 1.6.6L21.6 5.1c.6-.5.7-1.2.4-1.7z" />
    </svg>
);

const SOCIAL_LINKS: { href: string; ariaLabel: string; glyph: React.ReactNode }[] = [
    { href: 'https://vk.ru/kmobn', ariaLabel: 'ВКонтакте', glyph: <VkGlyph /> },
    { href: 'https://t.me/karkasmaster40', ariaLabel: 'Telegram', glyph: <TelegramGlyph /> },
    { href: 'https://www.youtube.com/@KarkasMasterObninsk/videos', ariaLabel: 'YouTube', glyph: <IconYoutube aria-hidden="true" className="h-[18px] w-[18px]" /> },
];

// Contact Lens: сегмент контактов подсвечивается при наведении, линза-подсветка
// перекатывается между сегментами; клик = переход в новой вкладке, aria-label прежние.
const SocialLens: React.FC = () => {
    const [activeIndex, setActiveIndex] = React.useState<number | null>(null);
    const lensId = React.useId();

    return (
        <div className="inline-flex items-center gap-1">
            {SOCIAL_LINKS.map((link, index) => (
                <a
                    key={link.href}
                    href={link.href}
                    target="_blank"
                    rel="noreferrer"
                    aria-label={link.ariaLabel}
                    onMouseEnter={() => setActiveIndex(index)}
                    onMouseLeave={() => setActiveIndex(current => (current === index ? null : current))}
                    onFocus={() => setActiveIndex(index)}
                    onBlur={() => setActiveIndex(current => (current === index ? null : current))}
                    className="relative flex min-h-[44px] min-w-[44px] items-center justify-center rounded-full px-3 text-text-secondary transition-colors hover:text-text-primary focus-visible:text-text-primary focus-visible:outline-none"
                >
                    {activeIndex === index && (
                        <motion.span
                            layoutId={lensId}
                            aria-hidden="true"
                            transition={{ type: 'spring', stiffness: 380, damping: 30 }}
                            className="absolute inset-0 rounded-full bg-primary/15 shadow-[0_0_18px_rgba(220,38,38,0.35)] ring-1 ring-primary/40"
                        />
                    )}
                    <span className="relative" aria-hidden="true">
                        {link.glyph}
                    </span>
                </a>
            ))}
        </div>
    );
};

const LandingPage: React.FC<LandingPageProps> = ({ onOpenLogin, onOfflineMode }) => (
    <div className="mx-auto flex min-h-screen min-h-[100svh] w-full max-w-8xl flex-col bg-background px-6 text-text-primary sm:px-12 lg:px-20">
        <main className="grid flex-1 content-center items-center gap-6 py-6 md:grid-cols-[1fr_1.15fr] md:gap-10 md:py-12">
            <div className="md:pl-4">
                <a
                    href="https://karkasmaster.ru"
                    target="_blank"
                    rel="noreferrer"
                    className="inline-flex min-h-[44px] items-center gap-2 rounded-sm text-lg font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-primary sm:text-xl"
                >
                    Каркас Мастер
                    <svg aria-hidden="true" width="13" height="13" viewBox="0 0 16 16" fill="none">
                        <path d="M4 12 12 4M4 4h8v8" stroke="currentColor" strokeWidth="1.5" />
                    </svg>
                </a>
                <h1 className="mt-1 text-[clamp(3.75rem,8vw,7.5rem)] font-semibold leading-none tracking-[-0.05em]">
                    Сметы
                </h1>
                <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-2 sm:mt-10 sm:gap-x-7">
                    <button
                        type="button"
                        onClick={onOpenLogin}
                        className="inline-flex min-h-[48px] items-center justify-center rounded-md bg-primary px-8 font-semibold text-white transition-colors hover:bg-primary-hover focus-visible:outline-offset-4 focus-visible:outline-primary"
                    >
                        Войти
                    </button>
                    {onOfflineMode && (
                        <button
                            type="button"
                            onClick={onOfflineMode}
                            className="min-h-[48px] rounded-sm font-medium text-text-secondary transition-colors hover:text-text-primary focus-visible:outline-primary"
                        >
                            Работать офлайн
                        </button>
                    )}
                </div>
            </div>
            <img
                src={frameDrawing}
                alt=""
                width={1000}
                height={1000}
                className="pointer-events-none row-start-1 h-[clamp(7rem,27svh,15rem)] w-full select-none object-contain brightness-[2.4] md:col-start-2 md:h-[clamp(18rem,65svh,40rem)]"
            />
        </main>
        <footer className="flex justify-start border-t border-border/60 py-2 sm:py-3">
            <nav aria-label="Социальные сети">
                <SocialLens />
            </nav>
        </footer>
    </div>
);

export default LandingPage;
