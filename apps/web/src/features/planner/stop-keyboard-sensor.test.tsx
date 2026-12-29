import { DndContext, useDraggable, useSensor, useSensors } from '@dnd-kit/core';
import { act, fireEvent, render, screen } from '@testing-library/react';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { StopKeyboardSensor } from './stop-keyboard-sensor';

const said: string[] = [];

function Handle() {
  const { setNodeRef, listeners } = useDraggable({ id: 'stop' });
  return (
    <button ref={setNodeRef} {...listeners}>
      Drag
    </button>
  );
}

function Board() {
  const move = { x: 0, y: 25 };
  const sensors = useSensors(
    useSensor(StopKeyboardSensor, {
      coordinateGetter: (e) => (e.code === 'ArrowUp' ? move : undefined),
    }),
  );
  return (
    <DndContext
      sensors={sensors}
      onDragStart={() => said.push('lifted')}
      onDragMove={({ delta }) => said.push(`moved ${delta.y}`)}
      onDragEnd={() => said.push('dropped')}
      onDragCancel={() => said.push('cancelled')}
    >
      <Handle />
    </DndContext>
  );
}

const press = (code: string) => fireEvent.keyDown(screen.getByRole('button'), { code });
const timers = () => act(() => vi.runAllTimersAsync());

beforeEach(() => {
  said.length = 0;
  Element.prototype.scrollIntoView = () => undefined;
  vi.useFakeTimers();
  render(<Board />);
});
afterEach(async () => {
  // Ends a drag still open, whose keys would reach the next test.
  press('Escape');
  await timers();
  vi.useRealTimers();
});

it('keeps an arrow key pressed before the library listens', async () => {
  press('Space');
  press('ArrowUp');
  expect(said).toEqual(['lifted']);
  await timers();
  expect(said).toEqual(['lifted', 'moved 25']);
});

it('moves once for a key pressed later', async () => {
  press('Space');
  await timers();
  press('ArrowUp');
  await timers();
  expect(said).toEqual(['lifted', 'moved 25']);
});

it('an early Escape cancels, and the keys are free again', async () => {
  press('Space');
  press('Escape');
  await timers();
  expect(said).toEqual(['lifted', 'cancelled']);
  // fireEvent answers false when somebody took the key.
  expect(press('ArrowUp')).toBe(true);
  expect(said).toHaveLength(2);
});
