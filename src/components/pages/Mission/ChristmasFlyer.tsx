import React, { useEffect, useRef, useState } from 'react'
import { createPortal } from 'react-dom'
import Text from 'src/components/primitives/Text'
import TextDecorator from 'src/components/primitives/TextDecorator'
import Stack from 'src/components/layouts/Stack'
import { christmasOutreachMedia } from 'src/data/christmasOutreachMedia'
import styles from './ChristmasFlyer.module.scss'
import modalStyles from './Flyers.module.scss'
import { AnimationOnScroll } from 'react-animation-on-scroll'

const ChristmasFlyer: React.FC = () => {
    const [selectedIndex, setSelectedIndex] = useState<number | null>(null)
    const closeButtonRef = useRef<HTMLButtonElement>(null)
    const selectedUrl = selectedIndex === null ? null : christmasOutreachMedia[selectedIndex]

    useEffect(() => {
        if (selectedIndex === null) return

        const previousFocus = document.activeElement as HTMLElement | null
        closeButtonRef.current?.focus()
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') setSelectedIndex(null)
        }
        document.addEventListener('keydown', handleEscape)
        const previousOverflow = document.body.style.overflow
        document.body.style.overflow = 'hidden'

        return () => {
            document.removeEventListener('keydown', handleEscape)
            document.body.style.overflow = previousOverflow
            previousFocus?.focus()
        }
    }, [selectedIndex])

    if (!christmasOutreachMedia.length) return null

    return (
        <>
            <AnimationOnScroll animateIn="animate__fadeIn" animateOnce>
                <section
                    className={styles['christmas-flyer']}
                    aria-label="Christmas Love Gift Outreach 2026"
                >
                    <Stack gap="large">
                        <Text tag="h2" size="header--large" className={styles['christmas-flyer__title']}>
                            <TextDecorator>
                                🌟 SEASON OF LOVE 🎁
                            </TextDecorator>
                        </Text>
                        <div className={styles['christmas-flyer__grid']}>
                            {christmasOutreachMedia.map((url, index) => (
                                <button
                                    type="button"
                                    key={`${index}-${url}`}
                                    className={`${styles['christmas-flyer__tile']} ${index < 2 ? styles['christmas-flyer__tile--main'] : styles['christmas-flyer__tile--portrait']}`}
                                    onClick={() => setSelectedIndex(index)}
                                    aria-label={`Open Christmas outreach ${/\.(mp4|webm|ogg|mov)(?:[?#]|$)/i.test(url) ? 'video' : 'photo'} ${index + 1}`}
                                    aria-haspopup="dialog"
                                >
                                    {/\.(mp4|webm|ogg|mov)(?:[?#]|$)/i.test(url) ? (
                                        <video
                                            src={url}
                                            muted
                                            playsInline
                                            preload="metadata"
                                            aria-hidden="true"
                                            tabIndex={-1}
                                        />
                                    ) : (
                                        <img
                                            src={url}
                                            alt={`Christmas Love Gift Outreach 2026 — photo ${index + 1}`}
                                            loading="lazy"
                                            decoding="async"
                                        />
                                    )}
                                    {/\.(mp4|webm|ogg|mov)(?:[?#]|$)/i.test(url) && (
                                        <span className={styles['christmas-flyer__expand']} aria-hidden="true">▶</span>
                                    )}
                                </button>
                            ))}
                        </div>
                    </Stack>
                </section>
            </AnimationOnScroll>
            {selectedUrl && createPortal(
                <div className={modalStyles['modal']} onClick={() => setSelectedIndex(null)}>
                    <div
                        className={modalStyles['modal__content']}
                        onClick={(event) => event.stopPropagation()}
                        role="dialog"
                        aria-modal="true"
                        aria-label="Christmas outreach media"
                    >
                        <button
                            ref={closeButtonRef}
                            type="button"
                            className={modalStyles['modal__close']}
                            onClick={() => setSelectedIndex(null)}
                            aria-label="Close media viewer"
                        >
                            ×
                        </button>
                        <div className={modalStyles['modal__image']}>
                            {/\.(mp4|webm|ogg|mov)(?:[?#]|$)/i.test(selectedUrl) ? (
                                <video
                                    className={styles['christmas-flyer__expanded-media']}
                                    src={selectedUrl}
                                    controls
                                    autoPlay
                                    playsInline
                                    aria-label="Christmas outreach video"
                                />
                            ) : (
                                <img
                                    className={styles['christmas-flyer__expanded-media']}
                                    src={selectedUrl}
                                    alt="Christmas Love Gift Outreach 2026"
                                />
                            )}
                        </div>
                    </div>
                </div>,
                document.body
            )}
        </>
    )
}

export default ChristmasFlyer
