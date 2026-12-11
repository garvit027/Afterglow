export interface User {
  id: string;
  name: string;
  email: string;
  role: 'user' | 'admin';
}

export interface Session {
  user: User;
  token: string;
}

export interface AuthProvider {
  id: string;
  name: string;
}

export type EventKind = 'live' | 'movie';

export interface EventInput {
  kind: EventKind;
  runtimeMinutes?: number | null;
  titleCode?: string | null;
  eventCode: string;
  name: string;
  venue: string;
  category: string;
  dateTime: string;
  ticketPrice: number;
  seatsAvailable: number;
  description?: string;
  imageKey?: string;
}

export interface TicketEvent extends Omit<EventInput, 'runtimeMinutes' | 'titleCode'> {
  id: string;
  runtimeMinutes?: number;
  titleCode?: string;
  isDeleted?: boolean;
}

export type SectionId = 'floor' | 'front' | 'balcony';

export interface LiveSection {
  id: SectionId;
  name: string;
  seatsAvailable: number;
  ticketPrice: number;
  description?: string;
}

export interface MovieSeat {
  id: string;
  label: string;
  number: number;
  available: boolean;
  recommended?: boolean;
}

export type BookingLayout =
  | { kind: 'live'; sections: LiveSection[] }
  | {
    kind: 'movie';
    rows: { label: string; seats: MovieSeat[] }[];
    page: number;
    pageCount: number;
    ticketPrice: number;
  };

export type BookingInput = { tickets: number } & ({ sectionId: SectionId } | { seatIds: string[] });

export type BookingSelection =
  | { kind: 'live'; sectionId: SectionId; sectionName: string }
  | { kind: 'movie'; seatIds: string[] };

export interface Booking {
  id: string;
  eventId: string;
  tickets: number;
  totalPrice: number;
  bookedAt: string;
  status: 'confirmed' | 'cancelled';
  event: TicketEvent;
  selection?: BookingSelection;
}

export interface CheckoutQuote {
  id: string;
  eventId: string;
  tickets: number;
  unitPrice: number;
  totalPrice: number;
  expiresAt: string;
  selection?: BookingSelection;
  event: TicketEvent;
}

export interface Filters {
  q: string;
  venue: string;
  category: string;
  from: string;
  to: string;
  minPrice: string;
  maxPrice: string;
}

export const emptyFilters: Filters = {
  q: '', venue: '', category: '', from: '', to: '', minPrice: '', maxPrice: '',
};

const baseUrl = (import.meta.env.VITE_API_BASE_URL || '').replace(/\/+$/, '');

export class ApiError extends Error {
  constructor(
    message: string,
    readonly status: number,
    readonly code?: string,
  ) {
    super(message);
    this.name = 'ApiError';
  }
}

interface RequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'DELETE';
  body?: unknown;
  token?: string;
  signal?: AbortSignal;
  sameOrigin?: boolean;
}

async function request<T>(path: string, options: RequestOptions = {}): Promise<T> {
  const { method = 'GET', body, token, signal, sameOrigin } = options;
  const headers = new Headers({ Accept: 'application/json' });
  if (token) headers.set('Authorization', `Bearer ${token}`);
  if (body !== undefined) headers.set('Content-Type', 'application/json');

  let response: Response;
  try {
    response = await fetch(`${sameOrigin ? '' : baseUrl}/api${path}`, {
      method,
      headers,
      signal,
      body: body === undefined ? undefined : JSON.stringify(body),
    });
  } catch (error) {
    if (signal?.aborted) throw error;
    throw new ApiError('We couldn’t reach Afterglow. Check your connection and try again.', 0);
  }

  if (response.status === 204) return undefined as T;
  const data = await response.json().catch(() => undefined);
  if (!response.ok) {
    throw new ApiError(
      data?.error?.message ?? 'Something went wrong. Please try again.',
      response.status,
      data?.error?.code,
    );
  }
  if (data === undefined) throw new ApiError('Afterglow returned an unexpected response.', response.status);
  return data as T;
}

export function localDateBoundary(value: string, endOfDay = false): string {
  return new Date(`${value}T${endOfDay ? '23:59:59.999' : '00:00:00.000'}`).toISOString();
}

export function searchParams(filters: Filters): URLSearchParams {
  const params = new URLSearchParams();
  for (const [key, value] of Object.entries(filters)) {
    if (!value.trim()) continue;
    if (key === 'from' || key === 'to') {
      params.set(key, localDateBoundary(value, key === 'to'));
    } else {
      params.set(key, value.trim());
    }
  }
  return params;
}

export const api = {
  getAuthProviders: (signal?: AbortSignal) =>
    request<{ providers: AuthProvider[] }>('/auth/providers', { signal, sameOrigin: true }),
  oauthUrl: (providerId: string) => `/api/auth/oauth/${encodeURIComponent(providerId)}`,
  exchangeOAuth: () => request<Session>('/auth/oauth/exchange', {
    method: 'POST', body: {}, sameOrigin: true,
  }),
  getSession: (token: string, signal?: AbortSignal) =>
    request<{ user: User }>('/auth/me', { token, signal }),
  signIn: (email: string, password: string) =>
    request<Session>('/auth/login', { method: 'POST', body: { email, password } }),
  register: (name: string, email: string, password: string) =>
    request<Session>('/auth/register', { method: 'POST', body: { name, email, password } }),
  getEvents: (
    token: string,
    filters: Filters,
    options: { signal?: AbortSignal; includePast?: boolean; kind?: EventKind } = {},
  ) => {
    const params = searchParams(filters);
    if (options.includePast) params.set('includePast', 'true');
    if (options.kind) params.set('kind', options.kind);
    const path = params.size ? `/events/search?${params.toString()}` : '/events';
    return request<{ events: TicketEvent[] }>(path, { token, signal: options.signal });
  },
  getEvent: (token: string, id: string) =>
    request<{ event: TicketEvent }>(`/events/${encodeURIComponent(id)}`, { token }),
  getBookingLayout: (token: string, id: string, page: number, signal?: AbortSignal) =>
    request<{ layout: BookingLayout }>(`/events/${encodeURIComponent(id)}/layout?page=${page}`, { token, signal }),
  createCheckout: (token: string, id: string, input: BookingInput) =>
    request<{ quote: CheckoutQuote }>(`/events/${encodeURIComponent(id)}/checkout`, {
      method: 'POST', token, body: input,
    }),
  book: (token: string, id: string, quoteId: string) =>
    request<{ booking: Booking; event: TicketEvent }>(`/events/${encodeURIComponent(id)}/book`, {
      method: 'POST', token, body: { quoteId },
    }),
  getBookings: (token: string, signal?: AbortSignal) =>
    request<{ bookings: Booking[] }>('/bookings/me', { token, signal }),
  cancel: (token: string, id: string) =>
    request<{ booking: Booking; event: TicketEvent }>(`/bookings/${encodeURIComponent(id)}/cancel`, {
      method: 'POST', token,
    }),
  saveEvent: (token: string, event: Partial<EventInput>, id?: string) =>
    request<{ event: TicketEvent }>(id ? `/events/${encodeURIComponent(id)}` : '/events', {
      method: id ? 'PUT' : 'POST', token, body: event,
    }),
  addSeats: (token: string, id: string, seats: number) =>
    request<{ event: TicketEvent }>(`/events/${encodeURIComponent(id)}/add-seats`, {
      method: 'POST', token, body: { seats },
    }),
  deleteEvent: (token: string, id: string) =>
    request<void>(`/events/${encodeURIComponent(id)}`, { method: 'DELETE', token }),
};
