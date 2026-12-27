'use client';

import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuLabel,
  DropdownMenuSeparator,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu';
import { Avatar, AvatarFallback, AvatarImage } from '@/components/ui/avatar';
import { useUser } from '@/contexts/UserContext';
import { useAuth } from '@/lib/hooks/useAuth';
import { Settings, LogOut } from 'lucide-react';
import Link from 'next/link';
import { toast } from '@/lib/toast';
import { useI18n } from '@/contexts/I18nContext';

export function UserMenu() {
  const { user } = useUser();
  const { logout } = useAuth();
  const { t } = useI18n();

  if (!user) return null;

  const handleLogout = async () => {
    try {
      await logout();
      toast.success(t('success.logout'));
    } catch {
      toast.error(t('errors.logout-failed'));
    }
  };

  return (
    <DropdownMenu>
      <DropdownMenuTrigger
        className="flex h-11 w-11 items-center justify-center rounded-full focus:outline-none focus-visible:ring-2 focus-visible:ring-ring"
        aria-label={t('ui.user-menu')}
      >
        <Avatar className="h-8 w-8">
          {user.avatar && <AvatarImage src={user.avatar} alt={user.username || 'User'} />}
          <AvatarFallback className="text-xs">
            {user.username?.[0]?.toUpperCase() || 'U'}
          </AvatarFallback>
        </Avatar>
      </DropdownMenuTrigger>

      <DropdownMenuContent align="end" className="w-60">
        <DropdownMenuLabel>
          <p className="truncate text-sm font-medium">{user.username}</p>
          {user.email && (
            <p className="truncate text-xs font-normal text-muted-foreground">{user.email}</p>
          )}
        </DropdownMenuLabel>

        <DropdownMenuSeparator />

        <DropdownMenuItem asChild className="min-h-[44px] cursor-pointer">
          <Link href="/settings/notifications">
            <Settings className="mr-2 h-4 w-4" aria-hidden="true" />
            {t('nav.settings')}
          </Link>
        </DropdownMenuItem>

        <DropdownMenuItem
          onClick={handleLogout}
          className="min-h-[44px] cursor-pointer text-destructive focus:text-destructive"
        >
          <LogOut className="mr-2 h-4 w-4" aria-hidden="true" />
          {t('nav.logout')}
        </DropdownMenuItem>
      </DropdownMenuContent>
    </DropdownMenu>
  );
}
