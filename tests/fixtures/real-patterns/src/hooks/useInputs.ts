import { useState } from 'react';

export default function useInputs(initial: string) {
  const [value, setValue] = useState(initial);
  const onChange = (e: { target: { value: string } }) => setValue(e.target.value);
  return [value, onChange] as const;
}
