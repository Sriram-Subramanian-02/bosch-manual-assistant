export type Manual = { id: string; name: string; brand: string; category: string };
export type Conversation = { id: string; manual_id: string; title: string; updated_at: string };
export type Source = { id: number; manual_id: string; car: string; page: number; excerpt: string };
export type Illustration = { id: string; manual_id: string; car?: string; page: number };
export type Message = {
  id: string; role: 'user' | 'assistant'; content: string; attachment?: string;
  sources: Source[]; images: Illustration[];
};

export async function api<T>(path: string, options?: RequestInit): Promise<T> {
  const response = await fetch(`/api/${path}`, { ...options, headers: { 'Content-Type': 'application/json', ...options?.headers } });
  if (!response.ok) {
    if (response.status === 401 && typeof window !== 'undefined') window.location.replace('/sign-in');
    const error = await response.json().catch(() => ({}));
    throw new Error(typeof error.detail === 'string' ? error.detail : 'Something went wrong. Please try again.');
  }
  return response.status === 204 ? undefined as T : response.json();
}
