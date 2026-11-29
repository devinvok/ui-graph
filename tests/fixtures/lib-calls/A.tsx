import React from 'react';
import { createPortal } from 'react-dom';

export function ByMember() {
  return <button onClick={() => React.startTransition(() => {})}>Member</button>;
}
export function ByFunction() {
  return <button onClick={() => createPortal(null, document.body)}>Function</button>;
}
export function Plain() {
  return <button onClick={(e) => { e.preventDefault(); parseInt('1'); }}>Plain</button>;
}
