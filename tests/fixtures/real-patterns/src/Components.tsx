import React, { useState } from 'react';
import { useSearchParams, useNavigate, useFetcher } from 'react-router-dom';
import { useForm } from 'react-hook-form';
import { useDeleteItem } from '@/hooks/useItems';
import useInputs from '@/hooks/useInputs';
import { followUser, unfollowUser, saveItem } from '@/api/client';
import { updateField, removeAll, store } from '@/state/items.slice';

export function Tags() {
  const [tags, setTags] = useState<string[]>(['a']);
  const removeTag = (t: string) => setTags((xs) => xs.filter((x) => x !== t));
  return <button onClick={() => removeTag('a')}>{tags.length}</button>;
}
export function Remove({ id }: { id: string }) {
  const del = useDeleteItem();
  const handleTap = () => del.mutate(id);
  return <button onClick={handleTap}>x</button>;
}
export function Paging() {
  const [params] = useSearchParams();
  const handleClearPage = () => { params.delete('page'); };
  return <button onClick={handleClearPage}>first</button>;
}
export function Typing() {
  const [v, onChange] = useInputs('');
  return <input value={v} onChange={onChange} />;
}
export function Session() {
  const navigate = useNavigate();
  const handleLogout = () => { navigate('/'); };
  const toggleTheme = () => { localStorage.setItem('theme', 'dark'); };
  const dropSession = () => { localStorage.removeItem('access_token'); };
  return <><button onClick={handleLogout}>out</button><button onClick={toggleTheme}>t</button><button onClick={dropSession}>d</button></>;
}
export function Follow({ name, following }: { name: string; following: boolean }) {
  const toggle = async () => { await (following ? unfollowUser : followUser)(name); };
  const fns = [followUser];
  const dynamic = () => { fns[0](name); };
  return <><button onClick={toggle}>f</button><button onClick={dynamic}>g</button></>;
}
export function Reduxy({ id }: { id: string }) {
  const typed = () => { store.dispatch(updateField('x')); };
  const wipe = () => { store.dispatch(removeAll(id)); };
  return <><button onClick={typed}>a</button><button onClick={wipe}>b</button></>;
}
export function Routed() {
  const fetcher = useFetcher();
  const handleTrash = () => { fetcher.submit(null, { action: '/items/1', method: 'delete' }); };
  return <button onClick={handleTrash}>trash</button>;
}
export function Valid() {
  const form = useForm();
  const onValid = async (data: object) => { await saveItem(data); };
  return <form onSubmit={form.handleSubmit(onValid)}><button>go</button></form>;
}
