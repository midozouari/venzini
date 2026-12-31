import { Compass } from 'lucide-react';
import { Link } from 'react-router';
import { useMe } from '@/api/hooks';
import { ContentArea } from '@/app/Shell';
import { Button } from '@/components/ui/button';
import { Panel } from '@/components/ui/panel';
import { EmptyState } from '@/components/ui/states';

export function NotFound() {
  const { data: me } = useMe();
  return (
    <ContentArea className="flex items-center justify-center">
      <Panel className="w-[480px]">
        <EmptyState
          icon={Compass}
          title="We couldn't find this page."
          action={
            <Button asChild>
              <Link to={me ? '/' : '/login'}>Go to my home page</Link>
            </Button>
          }
        />
      </Panel>
    </ContentArea>
  );
}
