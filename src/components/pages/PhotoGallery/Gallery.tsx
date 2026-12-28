import React, { useEffect, useState, useMemo, useRef } from 'react'
import { createPortal } from 'react-dom'
import { useResponsiveWidth } from 'src/hooks/useResponsiveWidth'
import styles from './Gallery.module.scss'
import { useScroll } from 'src/hooks/useScroll'
import { IContainer } from 'src/types/react-types'
import getRandomNumber from 'src/lib/get-random-number'

const isVideo = (url: string) => /\.(mp4|webm|ogg|mov|m4v)(?:[?#]|$)/i.test(url)

export interface GalleryProps {
    imageUrls: string[]
}


const Gallery: React.FC<GalleryProps> = ({ imageUrls }) => {

    const images = useMemo(() => imageUrls.map(url => ({
        src: url,
        alt: url,
        width: getRandomNumber(400, 600),
        height: getRandomNumber(400, 600)
    })), [imageUrls]);

    const device = useResponsiveWidth()
    const [modalImage, setModalImage] = useState<any>({})

    function generateGrid() {
        let Grid
        switch(device) {
            case 'mobile':
                Grid = generateColumns(images, 2)
                break;
            case 'tablet':
                Grid = generateColumns(images, 3)
                break;
            case 'desktop':
                Grid = generateColumns(images, 5)
                break;
            default:
                break;
        }

        return Grid
    }

    function generateColumns(images, columnCount) {
        let columns = []
        // setVarience(Array(columnCount).fill(Math.random()))
        for(var i = 0; i < columnCount; i++) {
            columns.push([])
        }

        for(var i = 0; i < images.length; i++) {
            const startIndex = 1
            const columnIndex = (i + startIndex) % columnCount
            const image = images[i]

            columns[columnIndex].push(
                <GalleryItem 
                    key={`item-${i}`} 
                    blurDataURL={image.blurDataURL}
                    alt={image.src}
                    src={image.src} 
                    width={image.width}
                    height={image.height}
                    onClick={() => setModalImage(image)}
                />
            )
        }
        
        const Columns = columns.map((column, i) => {
            return (
                <GalleryColumn key={`column-${i}`} varience={(((i + 2) % columnCount) * 0.1)}>
                    {column}
                </GalleryColumn>
            )
        })
        return Columns
    }

    const closeModal = () => {
        setModalImage({})
    }

    const Component = generateGrid()
    
    return (
        <React.Fragment>
            <ul className={styles['gallery']}>
                {Component}
            </ul>
            <div className={styles['gallery__shadow']} />
            <Modal 
                src={modalImage.src} 
                onClick={() => closeModal()}
                alt={modalImage.src}
                blurDataURL={modalImage.blurDataURL}
            />
        </React.Fragment>
    )
}

interface IGalleryItem {
    src: string,
    alt?: string,
    width: number,
    height: number,
    onClick: () => void
    blurDataURL?: string
}

const GalleryItem: React.FC<IGalleryItem> = ({ src, alt, width, height, onClick, blurDataURL }) => {

    return (
        <button 
            type="button"
            className={styles['gallery__item']}
            onClick={onClick}
            aria-label={`Open gallery ${isVideo(src) ? 'video' : 'photo'}`}
            aria-haspopup="dialog"
        >
            {isVideo(src) ? (
                <>
                    <video
                        src={src}
                        muted
                        playsInline
                        preload="metadata"
                        width={width}
                        height={height}
                        aria-hidden="true"
                        tabIndex={-1}
                    />
                    <span className={styles['gallery__play']} aria-hidden="true">▶</span>
                </>
            ) : (
                <img
                    src={src}
                    alt={alt}
                    width={width}
                    height={height}
                    loading="lazy"
                    style={{
                        objectFit: 'cover',
                        width: '100%',
                        height: '100%'
                    }}
                />
            )}
        </button>
    )
}

interface IGalleryColumn extends IContainer {
    varience: number
}

const GalleryColumn: React.FC<IGalleryColumn> = ({ children, varience }) => {
    const scrollY = useScroll()

    return (
        <div className={styles['gallery__column']} style={{ transform: `translateY(-${scrollY * varience}px)` }}>
            {children}
        </div>
    )
}

interface IModal {
    src: string,
    alt?: string,
    blurDataURL?: string
    onClick: () => void
}

const Modal: React.FC<IModal> = ({ src, alt, onClick }) => {
    const closeRef = useRef<HTMLButtonElement>(null)

    useEffect(() => {
        if (!src) return
        const previousOverflow = document.body.style.overflow
        const previousFocus = document.activeElement as HTMLElement | null
        document.body.style.overflow = 'hidden'
        closeRef.current?.focus()
        const handleEscape = (event: KeyboardEvent) => {
            if (event.key === 'Escape') onClick()
        }
        document.addEventListener('keydown', handleEscape)
        return () => {
            document.body.style.overflow = previousOverflow
            document.removeEventListener('keydown', handleEscape)
            previousFocus?.focus()
        }
    }, [src, onClick])

    if (!src) return null

    return createPortal(
        <div className={styles['gallery__modal']} onClick={onClick}>
            <div
                className={styles['gallery__modal__inner']}
                role="dialog"
                aria-modal="true"
                aria-label="Gallery media viewer"
            >
                <button ref={closeRef} type="button" className={styles['gallery__close']} onClick={onClick} aria-label="Close gallery viewer">×</button>
                {isVideo(src) ? (
                    <video
                        key={src}
                        src={src}
                        controls
                        autoPlay
                        playsInline
                        aria-label="Gallery video"
                        onClick={(event) => event.stopPropagation()}
                    />
                ) : (
                    <img src={src} alt={alt} />
                )}
            </div>
        </div>,
        document.body
    )
}

export default Gallery
