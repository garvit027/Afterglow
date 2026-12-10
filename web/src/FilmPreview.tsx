import { useEffect, useId, useRef, useState } from 'react';
import { ArrowUpRight, ImageOff, Play, X } from 'lucide-react';
import type { RadarFilm } from './radarFilms';

export function trailerAction(film: RadarFilm) {
  const label = film.trailer.label.toLowerCase();
  if (label.includes('title reveal')) return 'Watch title reveal';
  if (label.includes('teaser')) return 'Watch teaser';
  return 'Watch trailer';
}

interface FilmStillProps {
  src: string;
  alt: string;
  filmTitle?: string;
  officialUrl?: string;
  loading?: 'lazy' | 'eager';
}

export function FilmStill({ src, alt, filmTitle, officialUrl, loading = 'lazy' }: FilmStillProps) {
  const [failedSrc, setFailedSrc] = useState<string>();
  if (failedSrc !== src) return <img src={src} alt={alt} loading={loading} onError={() => setFailedSrc(src)} />;

  return (
    <div className="film-still-fallback">
      <ImageOff size={18} aria-hidden="true" />
      <span>{filmTitle || 'Still unavailable'}</span>
      {officialUrl && (
        <a
          href={officialUrl}
          target="_blank"
          rel="noreferrer"
          aria-label={`View official images for ${filmTitle} (opens in a new tab)`}
        >
          Official images <ArrowUpRight size={12} aria-hidden="true" />
        </a>
      )}
    </div>
  );
}

interface FilmPreviewProps {
  film: RadarFilm;
  startPlaying: boolean;
  onClose: () => void;
}

export function FilmPreview({ film, startPlaying, onClose }: FilmPreviewProps) {
  const dialog = useRef<HTMLDialogElement>(null);
  const closeButton = useRef<HTMLButtonElement>(null);
  const player = useRef<HTMLDivElement>(null);
  const titleId = useId();
  const [media, setMedia] = useState<'trailer' | number>(startPlaying ? 'trailer' : 0);
  const stills = [
    { src: film.image, alt: film.imageAlt },
    ...film.stills.filter(({ src }) => src !== film.image),
  ];
  const selectedStill = typeof media === 'number' ? stills[media] : undefined;
  const trailer = film.trailer;

  useEffect(() => {
    const element = dialog.current;
    const opener = document.activeElement;
    element?.showModal();
    closeButton.current?.focus({ preventScroll: true });
    return () => {
      element?.close();
      if (opener instanceof HTMLElement && opener.isConnected) opener.focus({ preventScroll: true });
    };
  }, []);

  function playTrailer() {
    setMedia('trailer');
    player.current?.focus({ preventScroll: true });
  }

  return (
    <dialog
      className="dialog film-preview"
      ref={dialog}
      aria-labelledby={titleId}
      onCancel={(event) => {
        event.preventDefault();
        onClose();
      }}
    >
      <header className="film-preview-header">
        <div>
          <p className="film-preview-tag">{film.tag}</p>
          <h2 id={titleId}>{film.title}</h2>
        </div>
        <button ref={closeButton} type="button" className="icon-button close-button" onClick={onClose} aria-label="Close film preview">
          <X size={21} aria-hidden="true" />
        </button>
      </header>
      <div className="film-preview-content">
        <div className="film-preview-media">
          <div className="film-player" ref={player} tabIndex={-1} role="group" aria-label="Film preview media">
            {selectedStill ? (
              <>
                <FilmStill
                  src={selectedStill.src}
                  alt={selectedStill.alt}
                  filmTitle={film.title}
                  officialUrl={film.officialUrl}
                  loading="eager"
                />
                <button type="button" className="film-play-button" onClick={playTrailer}>
                  <Play size={17} fill="currentColor" aria-hidden="true" /> {trailerAction(film)}
                </button>
              </>
            ) : (
              <iframe
                title={`${film.title} – ${trailer.label.toLowerCase()}`}
                src={`https://www.youtube-nocookie.com/embed/${encodeURIComponent(trailer.id)}?autoplay=1&rel=0`}
                allow="autoplay; encrypted-media; picture-in-picture; fullscreen"
                referrerPolicy="strict-origin-when-cross-origin"
                allowFullScreen
              />
            )}
          </div>
          <div className="film-media-caption">
            <span>{media === 'trailer' ? trailer.label : film.credit}</span>
            <a href={trailer.url} target="_blank" rel="noreferrer">
              Open official video <ArrowUpRight size={14} aria-hidden="true" />
              <span className="sr-only"> (opens in a new tab)</span>
            </a>
          </div>
          {stills.length > 1 && (
            <section aria-label="Film stills" className="film-stills">
              <h3>Film stills</h3>
              <div className="film-still-grid">
                {stills.map((still, index) => (
                  <button
                    key={still.src}
                    type="button"
                    aria-label={`View still ${index + 1}: ${still.alt}`}
                    aria-pressed={media === index}
                    onClick={() => setMedia(index)}
                  >
                    <FilmStill src={still.src} alt="" />
                  </button>
                ))}
              </div>
            </section>
          )}
        </div>
        <div className="film-preview-details">
          <p className="film-synopsis">{film.synopsis}</p>
          <section aria-label="Featured cast" className="film-cast">
            <h3>Featured cast</h3>
            <ul>
              {film.cast.map(({ name, role }) => (
                <li key={name}>
                  <strong>{name}</strong>
                  {role && <span>{role}</span>}
                </li>
              ))}
            </ul>
          </section>
          <a
            className="film-official-site"
            href={film.officialUrl}
            target="_blank"
            rel="noreferrer"
            aria-label={`Official site for ${film.title} (opens in a new tab)`}
          >
            Official site <ArrowUpRight size={14} aria-hidden="true" />
          </a>
        </div>
      </div>
    </dialog>
  );
}
