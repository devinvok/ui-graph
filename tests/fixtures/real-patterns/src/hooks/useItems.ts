import { useMutation } from '@tanstack/react-query';
import { deleteItem } from '@/api/client';

export const useDeleteItem = () => useMutation({ mutationFn: deleteItem });
