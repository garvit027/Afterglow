import {
  AudioLines, CalendarDays, Drama, Film, Grid2X2, Mic2, Orbit, Search, Trophy,
} from 'lucide-react';
import type { EventKind } from './api';

export const defaultKind: EventKind = 'live';

export const catalogModes = {
  live: {
    view: 'discover',
    label: 'Live Events',
    inputLabel: 'Live event',
    Icon: CalendarDays,
    heroImage: 'hero',
    eyebrow: 'Afterglow Live',
    headline: ['Go where the', 'good is.'],
    introduction: 'Concerts, courtside seats, and nights at the theatre. Find your next night out.',
    browse: 'Explore events',
    heading: 'Upcoming events',
    filterLabel: 'Event category',
    searchLabel: 'Search by event, venue, or category',
    placeholder: 'Search events or venues',
    result: 'event',
    spotlight: 'In the spotlight',
    SpotlightIcon: AudioLines,
    spotlightKey: 'neon',
    fallbackImage: 'bass',
    categories: [
      { value: 'concert', label: 'Concerts', image: 'neon', Icon: AudioLines },
      { value: 'sports', label: 'Sports', image: 'court', Icon: Trophy },
      { value: 'theatre', label: 'Theatre', image: 'stage', Icon: Drama },
      { value: 'conference', label: 'Conferences', image: 'future', Icon: Mic2 },
      { value: 'festival', label: 'Festivals', image: 'fields' },
      { value: 'comedy', label: 'Comedy', image: 'stage' },
      { value: 'other', label: 'Other', image: 'bass' },
    ],
  },
  movie: {
    view: 'movies',
    label: 'Movies',
    inputLabel: 'Movie screening',
    Icon: Film,
    heroImage: 'cinema-hero',
    eyebrow: 'Afterglow Cinema',
    headline: ['The big screen', 'is calling.'],
    introduction: 'Discover films worth going out for. Pick a showtime and make it a movie night.',
    browse: 'Browse showtimes',
    heading: 'Upcoming screenings',
    filterLabel: 'Movie genre',
    searchLabel: 'Search by movie, cinema, or genre',
    placeholder: 'Search movies or cinemas',
    result: 'screening',
    spotlight: 'Featured screening',
    SpotlightIcon: Film,
    spotlightKey: 'lighthouse',
    fallbackImage: 'cinema-hero',
    categories: [
      { value: 'mystery', label: 'Mystery', image: 'lighthouse', Icon: Search },
      { value: 'sci-fi', label: 'Sci-fi', image: 'orbit', Icon: Orbit },
      { value: 'drama', label: 'Drama', image: 'last-train', Icon: Drama },
      { value: 'action', label: 'Action', image: 'cinema-hero' },
      { value: 'comedy', label: 'Comedy', image: 'cinema-hero' },
      { value: 'documentary', label: 'Documentary', image: 'cinema-hero' },
    ],
  },
} as const;

export const catalogKinds = Object.keys(catalogModes) as EventKind[];
export type CatalogView = (typeof catalogModes)[EventKind]['view'];

export function kindForView(view: string) {
  return catalogKinds.find((kind) => catalogModes[kind].view === view);
}

export function quickCategories(kind: EventKind) {
  const all = { value: '', label: kind === 'movie' ? 'All movies' : 'All events', Icon: Grid2X2 };
  return [all, ...catalogModes[kind].categories.filter((category) => 'Icon' in category)];
}
