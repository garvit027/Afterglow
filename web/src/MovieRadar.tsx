import { useEffect, useRef, useState } from 'react';
import { Bookmark, BookmarkCheck, Play } from 'lucide-react';
import { FilmPreview, FilmStill, trailerAction } from './FilmPreview';
import { radarFilms } from './radarFilms';
import type { RadarFilm, RadarFilmId } from './radarFilms';

const storageKey = 'afterglow.movieWatchlist';

function parseWatchlist(raw: string | null): RadarFilmId[] {
  try {
    const saved: unknown = raw ? JSON.parse(raw) : [];
    return Array.isArray(saved) ? radarFilms.filter(({ id }) => saved.includes(id)).map(({ id }) => id) : [];
  } catch {
    return [];
  }
}

function getWatchlist() {
  try {
    return parseWatchlist(localStorage.getItem(storageKey));
  } catch {
    return [];
  }
}

export function MovieRadar() {
  const [watchlist, setWatchlist] = useState(getWatchlist);
  const [savedOnly, setSavedOnly] = useState(false);
  const [preview, setPreview] = useState<{ film: RadarFilm; startPlaying: boolean } | null>(null);
  const [storageUnavailable, setStorageUnavailable] = useState(false);
  const savedFilter = useRef<HTMLButtonElement>(null);
  const visibleFilms = savedOnly ? radarFilms.filter(({ id }) => watchlist.includes(id)) : radarFilms;

  useEffect(() => {
    function refresh(event: StorageEvent) {
      if (event.storageArea === localStorage && (event.key === storageKey || event.key === null)) {
        setWatchlist(parseWatchlist(event.newValue));
      }
    }

    window.addEventListener('storage', refresh);
    return () => window.removeEventListener('storage', refresh);
  }, []);

  function toggleSave(id: RadarFilmId) {
    const wasSaved = watchlist.includes(id);
    const next = wasSaved ? watchlist.filter((savedId) => savedId !== id) : [...watchlist, id];
    if (savedOnly && wasSaved) savedFilter.current?.focus();
    setWatchlist(next);
    try {
      localStorage.setItem(storageKey, JSON.stringify(next));
      setStorageUnavailable(false);
    } catch {
      setStorageUnavailable(true);
    }
  }

  return (
    <section className="movie-radar" aria-labelledby="radar-title">
      <header className="radar-header">
        <div>
          <h2 id="radar-title">On your radar</h2>
          <p>Watch official previews and save films you want to follow.</p>
        </div>
        <div className="radar-filters" role="group" aria-label="Filter movie watchlist">
          <button type="button" aria-pressed={!savedOnly} onClick={() => setSavedOnly(false)}>All picks</button>
          <button ref={savedFilter} type="button" aria-pressed={savedOnly} onClick={() => setSavedOnly(true)}>
            Saved picks <span className="radar-count" aria-hidden="true">{watchlist.length}</span>
          </button>
        </div>
      </header>
      <span className="sr-only" role="status">
        {watchlist.length} {watchlist.length === 1 ? 'film' : 'films'} saved.
      </span>
      {storageUnavailable && (
        <p className="radar-storage-notice" role="status">This browser blocked saved picks. Your changes last until you leave this page.</p>
      )}
      {visibleFilms.length > 0 ? (
        <div className="radar-grid">
          {visibleFilms.map((film) => {
            const saved = watchlist.includes(film.id);
            const watch = trailerAction(film);
            return (
              <article key={film.id} className="radar-card">
                <div className="radar-art">
                  <FilmStill src={film.image} alt={film.imageAlt} filmTitle={film.title} officialUrl={film.officialUrl} />
                  <button
                    type="button"
                    className={`radar-save${saved ? ' is-saved' : ''}`}
                    aria-label={`${saved ? 'Remove' : 'Save'} ${film.title}`}
                    onClick={() => toggleSave(film.id)}
                  >
                    {saved ? <BookmarkCheck size={18} aria-hidden="true" /> : <Bookmark size={18} aria-hidden="true" />}
                  </button>
                </div>
                <div className="radar-body">
                  <p>{film.tag}</p>
                  <h3>{film.title}</h3>
                  <div className="radar-actions">
                    <button
                      type="button"
                      className="radar-trailer"
                      aria-label={`${watch} for ${film.title}`}
                      onClick={() => setPreview({ film, startPlaying: true })}
                    >
                      <Play size={13} fill="currentColor" aria-hidden="true" /> {watch}
                    </button>
                    <button
                      type="button"
                      className="radar-details"
                      aria-label={`Film details for ${film.title}`}
                      onClick={() => setPreview({ film, startPlaying: false })}
                    >
                      Details
                    </button>
                  </div>
                </div>
              </article>
            );
          })}
        </div>
      ) : (
        <div className="radar-empty">
          <Bookmark size={21} aria-hidden="true" />
          <h3>No saved films yet</h3>
          <button type="button" className="text-button" onClick={() => setSavedOnly(false)}>Browse all picks</button>
        </div>
      )}
      {preview && (
        <FilmPreview
          key={preview.film.id}
          film={preview.film}
          startPlaying={preview.startPlaying}
          onClose={() => setPreview(null)}
        />
      )}
    </section>
  );
}
