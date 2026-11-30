import axios from 'axios';

export const apiClient = axios.create({ baseURL: '/api' });
export const deleteItem = (id: string) => apiClient.delete(`/items/${id}`);
export const saveItem = (body: object) => apiClient.post('/items', body);
export const followUser = (name: string) => apiClient.post(`/profiles/${name}/follow`);
export const unfollowUser = (name: string) => apiClient.delete(`/profiles/${name}/follow`);
