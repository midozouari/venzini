import { KeyboardSensor, type KeyboardSensorProps } from '@dnd-kit/core';

/**
 * The keyboard drag of a stop. The library starts to listen to the keys in a timer, a moment after the stop is
 * lifted: a key pressed before that did nothing. Such a key is kept, and given to the drag once it listens.
 */
export class StopKeyboardSensor extends KeyboardSensor {
  constructor(props: KeyboardSensorProps) {
    // Sets the timer of the library; the one below comes after it.
    super(props);
    const { target } = props.event;
    const early: KeyboardEvent[] = [];
    const keep = (event: KeyboardEvent) => {
      event.preventDefault();
      event.stopImmediatePropagation();
      early.push(event);
    };
    // Capture: the key that lifted the stop is already past this point.
    document.addEventListener('keydown', keep, true);
    setTimeout(() => {
      document.removeEventListener('keydown', keep, true);
      for (const event of early) target?.dispatchEvent(new KeyboardEvent('keydown', event));
    });
  }
}
