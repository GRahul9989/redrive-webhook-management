import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import App from './App.jsx';

let authenticated;

function jsonResponse(status, data) {
  return {
    ok: status < 400,
    status,
    json: async () => (status < 400 ? { data } : { error: { code: 'UNAUTHENTICATED', message: 'Sign in.' } }),
  };
}

function renderApp(path) {
  const client = new QueryClient({ defaultOptions: { queries: { retry: false } } });
  return render(
    <QueryClientProvider client={client}>
      <MemoryRouter initialEntries={[path]}>
        <App />
      </MemoryRouter>
    </QueryClientProvider>,
  );
}

beforeEach(() => {
  authenticated = false;
  globalThis.fetch = vi.fn(async (path) => {
    if (path === '/api/auth/me') {
      return authenticated ? jsonResponse(200, { email: 'owner@example.test' }) : jsonResponse(401);
    }
    if (path === '/api/auth/login') {
      authenticated = true;
      return jsonResponse(200, { email: 'owner@example.test' });
    }
    if (path === '/api/stats/overview') {
      return jsonResponse(200, { events: 0, deliveries: {}, destinations: [], hourly: [] });
    }
    if (String(path).startsWith('/api/events')) {
      return { ok: true, status: 200, json: async () => ({ data: [], nextCursor: null }) };
    }
    if (path === '/api/sources') return jsonResponse(200, []);
    return jsonResponse(404);
  });
  globalThis.EventSource = class {
    onopen;
    onerror;
    constructor() {
      queueMicrotask(() => this.onopen?.());
    }
    addEventListener() {}
    close() {}
  };
});

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

describe('Redrive application shell', () => {
  it('signs the owner in and opens the overview', async () => {
    const user = userEvent.setup();
    renderApp('/login');
    await user.type(await screen.findByLabelText('Email'), 'owner@example.test');
    await user.type(await screen.findByLabelText('Password'), 'a local password');
    await user.click(screen.getByRole('button', { name: 'Sign in' }));
    await waitFor(() => expect(screen.getByRole('heading', { name: 'Overview' })).toBeInTheDocument());
    await waitFor(() => expect(screen.getByText('Live updates on')).toBeInTheDocument());
  });

  it('shows a useful empty state when no webhooks have arrived', async () => {
    authenticated = true;
    renderApp('/inbox');
    expect(await screen.findByText('No webhooks captured')).toBeInTheDocument();
    expect(screen.getByRole('link', { name: 'Set up a source' })).toBeInTheDocument();
  });
});
