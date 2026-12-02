'use client';

import React, { useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  FileText,
  PlusCircle,
  Users,
  CheckSquare,
  Paperclip,
  Clock,
  HelpCircle,
  LifeBuoy,
  Library,
  Bell,
  User,
  Shield,
  Layers,
  Award,
  BookOpen,
  FileCheck,
  Send,
  Eye,
  Settings,
  Scale,
  FolderLock,
  History,
  BarChart3,
  Building,
  Menu,
  X,
  ChevronDown,
  LogOut,
  ExternalLink
} from 'lucide-react';
import { NotificationBell } from '../notifications/NotificationBell';

export type PortalRoleType = 'Student' | 'Faculty' | 'Reviewer' | 'Legal' | 'Administrator';

interface NavItem {
  name: string;
  href: string;
  icon: React.ComponentType<{ className?: string }>;
  badge?: string | number;
  section?: string;
  disabled?: boolean;
}

interface PortalShellUser {
  fullName?: string;
  email?: string;
}

interface PortalShellProps {
  role: PortalRoleType;
  currentPath: string;
  title: string;
  subtitle?: string;
  actions?: React.ReactNode;
  children: React.ReactNode;
  isBackendConnected?: boolean;
  user?: PortalShellUser | null;
}

export function PortalShell({
  role,
  currentPath,
  title,
  subtitle,
  actions,
  children,
  isBackendConnected = false,
  user = null
}: PortalShellProps) {
  const router = useRouter();
  const [mobileMenuOpen, setMobileMenuOpen] = useState(false);
  const [logoutError, setLogoutError] = useState<string>('');
  const [loggingOut, setLoggingOut] = useState(false);

  const displayName = user?.fullName || `${role} User`;
  const displayEmail = user?.email || '';
  const avatarInitials = displayName
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((p) => p[0]?.toUpperCase() || '')
    .join('') || role[0];

  const handleLogout = async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    setLogoutError('');
    const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';
    try {
      const csrfRes = await fetch(`${backendUrl}/api/v1/auth/csrf`, {
        method: 'GET',
        credentials: 'include'
      });
      if (!csrfRes.ok) {
        setLogoutError('Unable to initialize logout security token.');
        return;
      }
      const csrfData = await csrfRes.json();
      const csrfToken = csrfData?.csrfToken;
      if (!csrfToken) {
        setLogoutError('Missing CSRF token for logout.');
        return;
      }

      const logoutRes = await fetch(`${backendUrl}/api/v1/auth/logout`, {
        method: 'POST',
        credentials: 'include',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        }
      });

      if (!logoutRes.ok) {
        setLogoutError('Logout request failed. Session may still be active.');
        return;
      }

      router.push('/login');
    } catch {
      setLogoutError('Network error during logout. Please try again.');
    } finally {
      setLoggingOut(false);
    }
  };

  const roleThemes: Record<
    PortalRoleType,
    {
      badgeBg: string;
      badgeText: string;
      accentBg: string;
      hoverBg: string;
      activeBg: string;
      activeText: string;
      portalLabel: string;
      homeUrl: string;
    }
  > = {
    Student: {
      badgeBg: 'bg-blue-100',
      badgeText: 'text-blue-800',
      accentBg: 'bg-blue-600',
      hoverBg: 'hover:bg-blue-50 hover:text-blue-700',
      activeBg: 'bg-blue-600 text-white',
      activeText: 'text-white',
      portalLabel: 'Student Portal',
      homeUrl: '/student/dashboard'
    },
    Faculty: {
      badgeBg: 'bg-emerald-100',
      badgeText: 'text-emerald-800',
      accentBg: 'bg-emerald-600',
      hoverBg: 'hover:bg-emerald-50 hover:text-emerald-700',
      activeBg: 'bg-emerald-600 text-white',
      activeText: 'text-white',
      portalLabel: 'Faculty Portal',
      homeUrl: '/faculty/dashboard'
    },
    Reviewer: {
      badgeBg: 'bg-purple-100',
      badgeText: 'text-purple-800',
      accentBg: 'bg-purple-600',
      hoverBg: 'hover:bg-purple-50 hover:text-purple-700',
      activeBg: 'bg-purple-600 text-white',
      activeText: 'text-white',
      portalLabel: 'Reviewer Portal',
      homeUrl: '/reviewer/dashboard'
    },
    Legal: {
      badgeBg: 'bg-amber-100',
      badgeText: 'text-amber-800',
      accentBg: 'bg-amber-600',
      hoverBg: 'hover:bg-amber-50 hover:text-amber-700',
      activeBg: 'bg-amber-600 text-white',
      activeText: 'text-white',
      portalLabel: 'Legal & Patent Portal',
      homeUrl: '/legal/dashboard'
    },
    Administrator: {
      badgeBg: 'bg-rose-100',
      badgeText: 'text-rose-800',
      accentBg: 'bg-rose-600',
      hoverBg: 'hover:bg-rose-50 hover:text-rose-700',
      activeBg: 'bg-rose-600 text-white',
      activeText: 'text-white',
      portalLabel: 'Admin Governance',
      homeUrl: '/admin/dashboard'
    }
  };

  const theme = roleThemes[role];

  const navigationConfig: Record<PortalRoleType, NavItem[]> = {
    Student: [
      { name: 'Dashboard', href: '/student/dashboard', icon: Layers },
      { name: 'My Disclosures', href: '/student/disclosures', icon: FileText, badge: 2 },
      { name: 'Create Disclosure', href: '/student/create', icon: PlusCircle },
      { name: 'Inventor Management', href: '/student/inventors', icon: Users },
      { name: 'Consent Status', href: '/student/consent', icon: CheckSquare },
      { name: 'Attachments', href: '/student/attachments', icon: Paperclip },
      { name: 'Submission Checklist', href: '/student/checklist', icon: FileCheck },
      { name: 'Submission Tracking', href: '/student/tracking', icon: Clock },
      { name: 'Clarifications', href: '/student/clarifications', icon: HelpCircle },
      { name: 'Leaderboard', href: '/student/leaderboard', icon: Award },
      { name: 'Notifications', href: '/student/notifications', icon: Bell },
      { name: 'Resources & Policies', href: '/student/library', icon: Library },
      { name: 'Help & Support', href: '/student/support', icon: LifeBuoy },
      { name: 'My Profile', href: '/student/profile', icon: User }
    ],
    Faculty: [
      { name: 'Dashboard', href: '/faculty/dashboard', icon: Layers },
      { name: 'Research Disclosures', href: '/faculty/disclosures', icon: BookOpen, badge: 3 },
      { name: 'Patent Tracking', href: '/faculty/tracking', icon: Clock },
      { name: 'Create Disclosure', href: '/faculty/create', icon: PlusCircle },
      { name: 'Manage Drafts', href: '/faculty/drafts', icon: FileText },
      { name: 'Inventor Management', href: '/faculty/inventors', icon: Users },
      { name: 'Consent Status', href: '/faculty/consent', icon: CheckSquare },
      { name: 'Attachments', href: '/faculty/attachments', icon: Paperclip },
      { name: 'Submission History', href: '/faculty/history', icon: History },
      { name: 'Leaderboard', href: '/faculty/leaderboard', icon: Award },
      { name: 'Notifications', href: '/faculty/notifications', icon: Bell },
      { name: 'Resources & Policies', href: '/faculty/library', icon: Library },
      { name: 'Help & Support', href: '/faculty/support', icon: LifeBuoy },
      { name: 'My Profile', href: '/faculty/profile', icon: User }
    ],
    Reviewer: [
      { name: 'Dashboard', href: '/reviewer/dashboard', icon: Layers },
      { name: 'Assigned Disclosures', href: '/reviewer/assigned', icon: FileText, badge: 2 },
      { name: 'Pending Reviews', href: '/reviewer/pending', icon: Clock, badge: 1 },
      { name: 'Document Viewer', href: '/reviewer/documents', icon: Eye },
      { name: 'Technical Evaluation', href: '/reviewer/evaluation', icon: Award },
      { name: 'Review Comments', href: '/reviewer/comments', icon: HelpCircle },
      { name: 'Recommendations', href: '/reviewer/recommendations', icon: CheckSquare },
      { name: 'Clarification Requests', href: '/reviewer/clarifications', icon: Send },
      { name: 'Review History', href: '/reviewer/history', icon: History },
      { name: 'Notifications', href: '/reviewer/notifications', icon: Bell },
      { name: 'Profile & Settings', href: '/reviewer/profile', icon: User }
    ],
    Legal: [
      { name: 'Dashboard', href: '/legal/dashboard', icon: Layers },
      { name: 'My Patent Cases', href: '/legal/patents', icon: Scale },
      { name: 'Reports', href: '/legal/reports', icon: BarChart3 },
      { name: 'Leaderboard', href: '/legal/leaderboard', icon: Award },
      { name: 'Notifications', href: '/legal/notifications', icon: Bell },
      { name: 'Resources & Policies', href: '/legal/library', icon: Library },
      { name: 'Help & Support', href: '/legal/support', icon: LifeBuoy },
      { name: 'My Profile', href: '/legal/profile', icon: User }
    ],
    Administrator: [
      { name: 'Dashboard', href: '/admin', icon: Layers, section: 'Overview' },
      { name: 'Users', href: '/admin/users', icon: Users, section: 'Management' },
      { name: 'Students', href: '/admin/students', icon: User, section: 'Management', disabled: true, badge: 'Soon' },
      { name: 'Faculty', href: '/admin/faculty', icon: Building, section: 'Management', disabled: true, badge: 'Soon' },
      { name: 'Legal Officers', href: '/admin/legal', icon: Scale, section: 'Management' },
      { name: 'Institutes', href: '/admin/institutes', icon: Building, section: 'Management' },
      { name: 'Patent Agent', href: '/admin/agent-profile', icon: User, section: 'Management' },
      { name: 'Resources & Policies', href: '/admin/library', icon: Library, section: 'Management' },
      { name: 'Disclosures', href: '/admin/disclosures', icon: FileText, section: 'IPR Operations' },
      { name: 'Patent Applications', href: '/admin/patents', icon: FolderLock, section: 'IPR Operations' },
      { name: 'Consent Verification', href: '/admin/consent-verification', icon: CheckSquare, section: 'IPR Operations', disabled: true, badge: 'Soon' },
      { name: 'Notifications', href: '/admin/notifications', icon: Bell, section: 'Monitoring' },
      { name: 'Audit Logs', href: '/admin/audit', icon: History, section: 'Monitoring' },
      { name: 'Reports', href: '/admin/reports', icon: BarChart3, section: 'Monitoring' },
      { name: 'Analytics', href: '/admin/analytics', icon: BarChart3, section: 'Monitoring' },
      { name: 'Leaderboard', href: '/admin/leaderboard', icon: Award, section: 'Monitoring' },
      { name: 'Support', href: '/admin/support', icon: LifeBuoy, section: 'Monitoring' },
      { name: 'My Profile', href: '/admin/profile', icon: User, section: 'Monitoring' }
    ]
  };

  const navItems = navigationConfig[role];

  const renderNavItems = (onNavigate?: () => void) => {
    let lastSection: string | undefined;
    return navItems.map((item) => {
      const showSectionHeader = item.section && item.section !== lastSection;
      if (item.section) {
        lastSection = item.section;
      }
      const isActive =
        currentPath === item.href ||
        (item.href === '/admin' && currentPath === '/admin/dashboard');
      const Icon = item.icon;

      return (
        <React.Fragment key={item.name}>
          {showSectionHeader && (
            <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 px-3 pt-3 pb-1 first:pt-0">
              {item.section}
            </p>
          )}
          {item.disabled ? (
            <span
              aria-disabled="true"
              title={`${item.name} — Coming soon`}
              className="flex items-center justify-between px-3 py-2 rounded-xl text-xs font-medium text-gray-400 cursor-not-allowed select-none"
            >
              <div className="flex items-center gap-2.5">
                <Icon className="w-4 h-4 text-gray-300" />
                <span>{item.name}</span>
              </div>
              {item.badge !== undefined && (
                <span className="text-[10px] px-1.5 py-0.5 rounded-full font-semibold bg-gray-100 text-gray-400">
                  {item.badge}
                </span>
              )}
            </span>
          ) : (
            <Link
              href={item.href}
              onClick={onNavigate}
              aria-current={isActive ? 'page' : undefined}
              className={`flex items-center justify-between px-3 py-2.5 rounded-xl text-xs font-semibold transition focus:outline-none focus:ring-2 focus:ring-blue-500 ${
                isActive
                  ? theme.activeBg
                  : `text-gray-700 ${theme.hoverBg}`
              }`}
            >
              <div className="flex items-center gap-2.5">
                <Icon className={`w-4 h-4 ${isActive ? 'text-white' : 'text-gray-500'}`} />
                <span>{item.name}</span>
              </div>
              {item.badge !== undefined && (
                <span
                  className={`text-[10px] px-1.5 py-0.5 rounded-full font-bold ${
                    isActive
                      ? 'bg-white/20 text-white'
                      : 'bg-gray-100 text-gray-600'
                  }`}
                >
                  {item.badge}
                </span>
              )}
            </Link>
          )}
        </React.Fragment>
      );
    });
  };

  return (
    <div className="min-h-screen bg-slate-50 flex flex-col antialiased">
      {/* Top Main Navigation Bar */}
      <header className="sticky top-0 z-40 bg-white border-b border-gray-200 shadow-sm">
        <div className="px-4 sm:px-6 lg:px-8 flex items-center justify-between h-16">
          {/* Left: Mobile Toggle & Brand */}
          <div className="flex items-center gap-3">
            <button
              type="button"
              onClick={() => setMobileMenuOpen(!mobileMenuOpen)}
              aria-label="Toggle navigation menu"
              aria-expanded={mobileMenuOpen}
              className="lg:hidden p-2 rounded-lg text-gray-500 hover:bg-gray-100 focus:outline-none focus:ring-2 focus:ring-blue-500"
            >
              {mobileMenuOpen ? <X className="w-5 h-5" /> : <Menu className="w-5 h-5" />}
            </button>

            <Link href="/" className="flex items-center gap-3">
              <div className="w-9 h-9 rounded-xl bg-gradient-to-br from-blue-700 to-indigo-900 text-white font-bold flex items-center justify-center text-base shadow-sm">
                PU
              </div>
              <div className="hidden sm:block">
                <span className="font-extrabold text-gray-900 tracking-tight text-base block leading-none">
                  Parul University
                </span>
                <span className="text-[11px] font-semibold text-gray-500 uppercase tracking-wider block mt-0.5">
                  IPR & Patent Cell
                </span>
              </div>
            </Link>

            <div className="hidden md:flex items-center ml-4 pl-4 border-l border-gray-200">
              <span className={`px-2.5 py-1 text-xs font-bold rounded-full ${theme.badgeBg} ${theme.badgeText}`}>
                {theme.portalLabel}
              </span>
            </div>
          </div>

          {/* Right: Connection Indicator, Profile, Logout */}
          <div className="flex items-center gap-2 sm:gap-4">
            {isBackendConnected && (
              <div className="hidden sm:flex items-center gap-1.5">
                <span className="inline-flex items-center gap-1 px-2.5 py-0.5 rounded-full text-xs font-semibold bg-emerald-50 text-emerald-700 border border-emerald-200">
                  <span className="w-1.5 h-1.5 rounded-full bg-emerald-500" />
                  Backend Connected
                </span>
              </div>
            )}

            {logoutError && (
              <span role="alert" className="text-xs text-rose-600 font-medium" data-testid="logout-error">
                {logoutError}
              </span>
            )}

            <NotificationBell role={role} enabled={Boolean(isBackendConnected)} />

            {/* User Profile Capsule */}
            <div className="flex items-center gap-2.5 pl-2 sm:pl-3 border-l border-gray-200">
              <div className="w-8 h-8 rounded-full bg-gray-900 text-white font-bold flex items-center justify-center text-xs shadow-sm">
                {avatarInitials}
              </div>
              <div className="hidden xl:block text-left">
                <p className="text-xs font-bold text-gray-900 leading-tight">{displayName}</p>
                {displayEmail && (
                  <p className="text-[10px] text-gray-500 leading-tight">{displayEmail}</p>
                )}
              </div>
              <button
                type="button"
                onClick={handleLogout}
                disabled={loggingOut}
                title="Logout"
                aria-label="Logout"
                data-testid="shell-logout-button"
                className="text-gray-400 hover:text-rose-600 p-1.5 rounded-lg hover:bg-gray-100 transition disabled:opacity-50"
              >
                <LogOut className="w-4 h-4" />
              </button>
            </div>
          </div>
        </div>
      </header>

      {/* Main Container with Sidebar + Content */}
      <div className="flex-1 flex max-w-7xl w-full mx-auto px-4 sm:px-6 lg:px-8 py-6 gap-6">
        {/* Desktop Sidebar Navigation */}
        <aside className="hidden lg:block w-64 shrink-0">
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 sticky top-24 space-y-6">
            <div>
              <p className="text-[11px] font-bold uppercase tracking-wider text-gray-400 px-3 mb-2">
                {role.toUpperCase()} WORKSPACE
              </p>
              <nav aria-label={`${role} navigation`} className="space-y-1">
                {renderNavItems()}
              </nav>
            </div>

            {/* Quick Links Footer */}
            <div className="pt-4 border-t border-gray-100">
              <p className="text-[10px] font-bold uppercase tracking-wider text-gray-400 px-3 mb-2">
                Institutional Portals
              </p>
              <div className="space-y-1">
                <Link
                  href="/dashboard"
                  className="flex items-center justify-between px-3 py-1.5 text-xs text-gray-600 hover:text-blue-600 hover:bg-gray-50 rounded-lg transition"
                >
                  <span>Student Live Dashboard</span>
                  <ExternalLink className="w-3 h-3 text-gray-400" />
                </Link>
                <Link
                  href="/unauthorized"
                  className="flex items-center justify-between px-3 py-1.5 text-xs text-gray-600 hover:text-rose-600 hover:bg-gray-50 rounded-lg transition"
                >
                  <span>Security Guard (403)</span>
                  <Shield className="w-3 h-3 text-gray-400" />
                </Link>
              </div>
            </div>
          </div>
        </aside>

        {/* Mobile Sidebar Modal */}
        {mobileMenuOpen && (
          <div className="fixed inset-0 z-50 lg:hidden bg-black/40 backdrop-blur-sm flex">
            <div className="w-72 bg-white h-full p-4 overflow-y-auto space-y-4">
              <div className="flex items-center justify-between pb-3 border-b border-gray-100">
                <span className="font-bold text-sm text-gray-900">{theme.portalLabel}</span>
                <button
                  type="button"
                  onClick={() => setMobileMenuOpen(false)}
                  aria-label="Close navigation menu"
                  className="p-1 text-gray-400 hover:text-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-blue-500"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
              <nav aria-label={`${role} mobile navigation`} className="space-y-1">
                {renderNavItems(() => setMobileMenuOpen(false))}
              </nav>
            </div>
          </div>
        )}

        {/* Center Main Work Content */}
        <main className="flex-1 min-w-0 space-y-6">
          {/* Page Sub-Header */}
          <div className="bg-white rounded-2xl border border-gray-200 shadow-sm p-6 flex flex-col sm:flex-row sm:items-center justify-between gap-4">
            <div>
              <div className="flex items-center gap-2">
                <h1 className="text-xl sm:text-2xl font-extrabold text-gray-900 tracking-tight">
                  {title}
                </h1>
                {!isBackendConnected && (
                  <span className="text-[10px] bg-amber-100 text-amber-800 font-bold px-2 py-0.5 rounded-full border border-amber-200">
                    UI Preview
                  </span>
                )}
              </div>
              {subtitle && <p className="text-xs sm:text-sm text-gray-500 mt-1">{subtitle}</p>}
            </div>
            {actions && <div className="flex items-center gap-3 shrink-0">{actions}</div>}
          </div>

          {/* Body Content */}
          <div className="space-y-6">{children}</div>
        </main>
      </div>
    </div>
  );
}
