import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, expect, it, vi } from 'vitest';
import type { ImportReceipt, IntakeProgress } from '@/lib/deviceGuide/useDeviceGuide';
import { ImportProgress } from './ImportProgress';

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
});

it('switches to the stage film on the structuring event and releases it for a partial result', () => {
  const query = window.matchMedia('(prefers-reduced-motion: reduce)');
  vi.spyOn(window, 'matchMedia').mockReturnValue({ ...query, matches: true });
  const receipt: ImportReceipt = {
    outcome: 'working',
    files: [{ name: 'guide.pdf' }],
    selected: 1,
    phases: ['reading'],
    stages: [],
  };
  const event: IntakeProgress = { name: 'guide.pdf', index: 1, total: 1, phase: 'reading' };
  const props = { compact: false, cancel: vi.fn() };
  const view = render(<ImportProgress {...props} receipt={receipt} progress={event} />);
  expect(view.container.querySelector('[data-film="document"]')).toBeTruthy();
  view.rerender(
    <ImportProgress {...props} receipt={receipt} progress={{ ...event, phase: 'structuring' }} />,
  );
  expect(view.container.querySelector('[data-film="stages"]')).toHaveTextContent(
    'Connecting document stages',
  );
  expect(view.container.querySelector('video')).toBeNull();
  view.rerender(<ImportProgress {...props} receipt={{ ...receipt, outcome: 'partial' }} progress={null} />);
  expect(view.container.querySelector('.processing-film')).toBeNull();
  expect(screen.getByRole('status')).toHaveTextContent('Import finished with notes');
});
