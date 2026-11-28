import { useState } from 'react';
import { fireEvent, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import App from './App';

vi.mock('./pages/Index.tsx', () => ({
  default: function HomeFixture({ section }: { section?: string }) {
    const [count, setCount] = useState(0);
    return (
      <main>
        <h1>{section || 'Homepage'}</h1>
        <button onClick={() => setCount(count + 1)}>Files {count}</button>
      </main>
    );
  },
}));
afterEach(() => {
  vi.unstubAllEnvs();
  window.history.replaceState(null, '', '/');
});

it('keeps a Pages session when a user follows or revisits homepage section fragments', async () => {
  vi.stubEnv('VITE_STATIC_HOSTING', 'true');
  window.history.replaceState(null, '', '/universal-ai-proctor/#surgical-case');
  render(<App />);
  expect(await screen.findByRole('heading', { name: 'surgical-case' })).toBeVisible();
  fireEvent.click(screen.getByRole('button', { name: 'Files 0' }));
  window.location.hash = 'session-setup';
  expect(await screen.findByRole('heading', { name: 'session-setup' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Files 1' })).toBeVisible();
  window.location.hash = '/';
  expect(await screen.findByRole('heading', { name: 'Homepage' })).toBeVisible();
  expect(screen.getByRole('button', { name: 'Files 1' })).toBeVisible();
});
