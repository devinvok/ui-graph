import { createSlice, createAsyncThunk } from '@reduxjs/toolkit';
import { deleteItem } from '@/api/client';

const slice = createSlice({ name: 'items', initialState: { q: '' }, reducers: { updateField(state, a) { state.q = a.payload; } } });
export const { updateField } = slice.actions;
export const removeAll = createAsyncThunk('items/removeAll', async (id: string) => { await deleteItem(id); });
export const store = { dispatch: (_a: unknown) => undefined, getState: () => ({}) };
