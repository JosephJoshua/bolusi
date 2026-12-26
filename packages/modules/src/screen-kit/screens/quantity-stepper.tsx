// The phone's quantity box: @bolusi/ui's stepper with what a typed text means (`useCountText`).
import { QuantityStepper as Stepper, type QuantityStepperProps as StepperProps } from '@bolusi/ui';

import { useCountText, type CountTextOptions } from '../count-text.js';

type Drawn = 'text' | 'onChangeText' | 'onBlur' | 'onStep' | 'problem' | 'raised' | 'min' | 'max';

export interface QuantityStepperProps
  extends Omit<StepperProps, Drawn | 'value'>, Omit<CountTextOptions, 'min'> {
  /** The least allowed; 0 unless given. */
  readonly min?: number | undefined;
}

export function QuantityStepper({
  value,
  onChange,
  onInvalid,
  min = 0,
  max,
  ...drawn
}: QuantityStepperProps): React.JSX.Element {
  const count = useCountText({ value, onChange, onInvalid, min, max });
  return <Stepper {...drawn} {...count} value={value} min={min} max={max} />;
}
