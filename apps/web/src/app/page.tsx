'use client';

import { useRouter } from 'next/navigation';
import { RolePortalPage } from '@/views/RolePortalPage';
import { useSetaraSession } from '@/context/SetaraSessionContext';

export default function HomePage() {
  const router = useRouter();
  const { state } = useSetaraSession();

  const totalItemCount = state.draft.items.reduce(
    (sum, item) => (item.status === 'unavailable' ? sum : sum + item.quantity),
    0
  );

  return (
    <RolePortalPage
      onNavigate={(route) => router.push(route)}
      orderNumber={state.draft.orderNumber}
      version={state.draft.version}
      itemCount={totalItemCount}
    />
  );
}
