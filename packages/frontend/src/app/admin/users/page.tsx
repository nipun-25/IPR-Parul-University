'use client';

import React, { useCallback, useEffect, useState } from 'react';
import { useRouter } from 'next/navigation';
import { PortalShell } from '../../../components/layout/PortalShell';
import { StatusBadge } from '../../../components/ui/StatusBadge';
import type { AccountStatus, AdminUserListItemDto, LegalClassification, PortalRole } from '@ipr/shared';
import {
  Users,
  UserPlus,
  Search,
  ChevronLeft,
  ChevronRight,
  AlertCircle,
  CheckCircle2,
  RefreshCw,
  Eye,
  Pencil,
  X,
  ShieldAlert
} from 'lucide-react';

interface AdminSessionUser {
  id: string;
  email: string;
  fullName: string;
  activeRoles: string[];
}

const INSTITUTIONAL_EMAIL_REGEX = /^[^@]+@paruluniversity\.ac\.in$/;
const PASSWORD_REGEX = /^(?=.*[a-z])(?=.*[A-Z])(?=.*[\d\W]).{8,128}$/;

export default function AdminUsersPage() {
  const router = useRouter();
  const [sessionUser, setSessionUser] = useState<AdminSessionUser | null>(null);
  const [csrfToken, setCsrfToken] = useState<string>('');
  const [isBackendConnected, setIsBackendConnected] = useState<boolean>(false);

  // Directory query state (server-side)
  const [searchInput, setSearchInput] = useState<string>('');
  const [appliedSearch, setAppliedSearch] = useState<string>('');
  const [roleFilter, setRoleFilter] = useState<'' | 'Student' | 'Faculty' | 'Legal'>('');
  const [classificationFilter, setClassificationFilter] = useState<'' | LegalClassification>('');
  const [limit, setLimit] = useState<number>(10);
  const [offset, setOffset] = useState<number>(0);

  // Directory data state
  const [users, setUsers] = useState<AdminUserListItemDto[]>([]);
  const [totalCount, setTotalCount] = useState<number>(0);
  const [loading, setLoading] = useState<boolean>(true);
  const [loadError, setLoadError] = useState<string>('');

  // Selected user details dialog
  const [selectedUser, setSelectedUser] = useState<AdminUserListItemDto | null>(null);

  // Add Legal Officer provisioning dialog
  const [showProvisionModal, setShowProvisionModal] = useState<boolean>(false);
  const [provFullName, setProvFullName] = useState<string>('');
  const [provEmail, setProvEmail] = useState<string>('');
  const [provClassification, setProvClassification] = useState<LegalClassification>('INTERNAL');
  const [provTempPassword, setProvTempPassword] = useState<string>('');
  const [provConfirmPassword, setProvConfirmPassword] = useState<string>('');
  const [provisioning, setProvisioning] = useState<boolean>(false);
  const [provisionError, setProvisionError] = useState<string>('');
  const [provisionSuccess, setProvisionSuccess] = useState<string>('');

  // Edit User dialog state
  const [editingUser, setEditingUser] = useState<AdminUserListItemDto | null>(null);
  const [editRole, setEditRole] = useState<PortalRole>('Student');
  const [editClassification, setEditClassification] = useState<'' | LegalClassification>('');
  const [editStatus, setEditStatus] = useState<AccountStatus>('ACTIVE');
  const [updatingUser, setUpdatingUser] = useState<boolean>(false);
  const [editError, setEditError] = useState<string>('');
  const [editSuccess, setEditSuccess] = useState<string>('');
  const [confirmingEdit, setConfirmingEdit] = useState<boolean>(false);

  const backendUrl = process.env.NEXT_PUBLIC_BACKEND_URL || 'http://localhost:4000';

  const fetchUsersDirectory = useCallback(
    async (
      searchVal: string,
      roleVal: string,
      classVal: string,
      limitVal: number,
      offsetVal: number
    ) => {
      const params = new URLSearchParams();
      params.set('limit', String(limitVal));
      params.set('offset', String(offsetVal));
      if (searchVal.trim()) params.set('search', searchVal.trim());
      if (roleVal) params.set('role', roleVal);
      if (roleVal === 'Legal' && classVal) params.set('legalClassification', classVal);

      const res = await fetch(`/api/bff/admin/users?${params.toString()}`, {
        credentials: 'include'
      });
      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        throw new Error(data.detail || data.message || `Failed to load users (${res.status}).`);
      }
      setUsers(Array.isArray(data.users) ? data.users : []);
      setTotalCount(Number(data?.pagination?.totalCount ?? 0));
    },
    []
  );

  const loadPage = useCallback(async () => {
    setLoading(true);
    setLoadError('');

    try {
      const sessRes = await fetch(`${backendUrl}/api/v1/auth/session`, {
        credentials: 'include'
      });
      if (!sessRes.ok) {
        if (sessRes.status === 401 || process.env.NODE_ENV === 'test') {
          router.push('/login');
          return;
        }
        setIsBackendConnected(false);
        setLoadError('Unable to verify your active Administrator session.');
        return;
      }

      const sessData = await sessRes.json();
      if (!sessData.authenticated || !sessData.user) {
        router.push('/login');
        return;
      }

      const roles: string[] = Array.isArray(sessData.user.activeRoles) ? sessData.user.activeRoles : [];
      if (!roles.includes('Administrator')) {
        router.push('/unauthorized');
        return;
      }

      setSessionUser(sessData.user);
      setCsrfToken(sessData.csrfToken || '');
      setIsBackendConnected(true);

      await fetchUsersDirectory(appliedSearch, roleFilter, classificationFilter, limit, offset);
    } catch (err: unknown) {
      setLoadError(err instanceof Error && err.message ? err.message : 'Unable to load portal users.');
      setUsers([]);
    } finally {
      setLoading(false);
    }
  }, [appliedSearch, backendUrl, classificationFilter, fetchUsersDirectory, limit, offset, roleFilter, router]);

  useEffect(() => {
    void loadPage();
  }, [loadPage]);

  const handleSearchSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    setOffset(0);
    setAppliedSearch(searchInput);
  };

  const handleRoleFilterChange = (newRole: '' | 'Student' | 'Faculty' | 'Legal') => {
    setRoleFilter(newRole);
    if (newRole !== 'Legal') {
      setClassificationFilter('');
    }
    setOffset(0);
  };

  const handleClassificationChange = (newClass: '' | LegalClassification) => {
    setClassificationFilter(newClass);
    setOffset(0);
  };

  const resetProvisionForm = () => {
    setProvFullName('');
    setProvEmail('');
    setProvClassification('INTERNAL');
    setProvTempPassword('');
    setProvConfirmPassword('');
    setProvisionError('');
  };

  const closeProvisionModal = () => {
    resetProvisionForm();
    setShowProvisionModal(false);
  };

  const openEditModal = (user: AdminUserListItemDto) => {
    const primaryRole = (user.roles[0] as PortalRole) || 'Student';
    setSelectedUser(null);
    setEditingUser(user);
    setEditRole(primaryRole);
    setEditClassification(
      primaryRole === 'Legal' ? user.legalClassification || 'INTERNAL' : ''
    );
    setEditStatus(user.status);
    setEditError('');
    setConfirmingEdit(false);
  };

  const closeEditModal = () => {
    setEditingUser(null);
    setEditError('');
    setConfirmingEdit(false);
  };

  const handleEditUserSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingUser || updatingUser) return;
    setEditError('');

    const normalizedClassification: LegalClassification | null =
      editRole === 'Legal' ? (editClassification as LegalClassification) : null;

    if (editRole === 'Legal' && normalizedClassification !== 'INTERNAL' && normalizedClassification !== 'EXTERNAL') {
      setEditError('Legal accounts require INTERNAL or EXTERNAL classification.');
      return;
    }

    if (editingUser.id === sessionUser?.id) {
      if (editRole !== 'Administrator') {
        setEditError('You cannot remove your own Administrator role.');
        return;
      }
      if (editStatus !== 'ACTIVE') {
        setEditError('You cannot suspend or deactivate your own Administrator account.');
        return;
      }
    }

    const currentPrimaryRole = editingUser.roles[0] || 'Student';
    const hasChanges =
      editRole !== currentPrimaryRole ||
      normalizedClassification !== editingUser.legalClassification ||
      editStatus !== editingUser.status;

    if (!hasChanges) {
      setEditError('No account changes detected.');
      return;
    }

    if (!confirmingEdit) {
      setConfirmingEdit(true);
      return;
    }

    setUpdatingUser(true);
    try {
      const res = await fetch(`/api/bff/admin/users/${editingUser.id}`, {
        method: 'PATCH',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        credentials: 'include',
        body: JSON.stringify({
          roles: [editRole],
          legalClassification: normalizedClassification,
          status: editStatus
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok) {
        setConfirmingEdit(false);
        setEditError(data.detail || data.message || 'Failed to update user account.');
        return;
      }

      const updatedEmail = editingUser.email;
      closeEditModal();
      setEditSuccess(
        `Updated account for ${updatedEmail} (Role: ${editRole}${normalizedClassification ? ` / ${normalizedClassification}` : ''}, Status: ${editStatus}).`
      );
      await fetchUsersDirectory(appliedSearch, roleFilter, classificationFilter, limit, offset);
    } catch {
      setConfirmingEdit(false);
      setEditError('Network error while updating user account.');
    } finally {
      setUpdatingUser(false);
    }
  };

  const handleProvisionSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (provisioning) return;

    const trimmedName = provFullName.trim();
    const normalizedEmail = provEmail.trim().toLowerCase();

    if (trimmedName.length < 2) {
      setProvisionError('Full name must be at least 2 characters.');
      return;
    }

    if (!normalizedEmail || !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(normalizedEmail)) {
      setProvisionError('Please enter a valid email address.');
      return;
    }

    if (provClassification === 'INTERNAL' && !INSTITUTIONAL_EMAIL_REGEX.test(normalizedEmail)) {
      setProvisionError('Internal Legal accounts require an @paruluniversity.ac.in email address.');
      return;
    }

    if (!PASSWORD_REGEX.test(provTempPassword)) {
      setProvisionError('Temporary password must be 8–128 characters with uppercase, lowercase, and a number or symbol.');
      return;
    }

    if (provTempPassword !== provConfirmPassword) {
      setProvisionError('Temporary password and confirmation do not match.');
      return;
    }

    setProvisioning(true);
    setProvisionError('');
    setProvisionSuccess('');

    try {
      const res = await fetch('/api/bff/admin/users', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-CSRF-Token': csrfToken
        },
        credentials: 'include',
        body: JSON.stringify({
          email: normalizedEmail,
          fullName: trimmedName,
          temporaryPassword: provTempPassword,
          roles: ['Legal'],
          legalClassification: provClassification
        })
      });

      const data = await res.json().catch(() => ({}));
      if (!res.ok || !data.success) {
        setProvisionError(data.detail || data.message || 'Failed to provision Legal Officer account.');
        return;
      }

      // Clear temporary passwords from memory immediately
      setProvTempPassword('');
      setProvConfirmPassword('');
      setShowProvisionModal(false);
      resetProvisionForm();
      setProvisionSuccess(
        `Provisioned ${provClassification} Legal account for ${normalizedEmail}. First-login password change is required.`
      );
      setOffset(0);
      await fetchUsersDirectory(appliedSearch, roleFilter, classificationFilter, limit, 0);
    } catch {
      setProvisionError('Network error while provisioning Legal Officer account.');
    } finally {
      setProvisioning(false);
    }
  };

  const currentPage = Math.floor(offset / limit) + 1;
  const totalPages = Math.max(1, Math.ceil(totalCount / limit));

  return (
    <PortalShell
      role="Administrator"
      currentPath="/admin/users"
      title="User Management"
      subtitle="Administrator Portal / Management / Users"
      isBackendConnected={isBackendConnected}
      user={sessionUser}
      actions={
        <button
          type="button"
          onClick={() => {
            resetProvisionForm();
            setProvisionSuccess('');
            setShowProvisionModal(true);
          }}
          data-testid="add-legal-officer-btn"
          className="inline-flex items-center gap-1.5 px-4 py-2 bg-rose-600 hover:bg-rose-700 text-white text-xs font-semibold rounded-xl shadow-sm transition focus:outline-none focus:ring-2 focus:ring-rose-500"
        >
          <UserPlus className="w-4 h-4" />
          <span>Add Legal Officer</span>
        </button>
      }
    >
      {provisionSuccess && (
        <div
          role="status"
          data-testid="provision-success-banner"
          className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs text-emerald-800"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{provisionSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setProvisionSuccess('')}
            aria-label="Dismiss success notice"
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {editSuccess && (
        <div
          role="status"
          data-testid="user-update-success-banner"
          className="bg-emerald-50 border border-emerald-200 rounded-2xl p-4 flex items-center justify-between gap-3 text-xs text-emerald-800"
        >
          <div className="flex items-center gap-2">
            <CheckCircle2 className="w-4 h-4 text-emerald-600 shrink-0" />
            <span>{editSuccess}</span>
          </div>
          <button
            type="button"
            onClick={() => setEditSuccess('')}
            aria-label="Dismiss update notice"
            className="text-emerald-700 hover:text-emerald-900"
          >
            <X className="w-4 h-4" />
          </button>
        </div>
      )}

      {/* Search & Filters */}
      <section className="bg-white rounded-2xl border border-gray-200 shadow-sm p-4 sm:p-5 space-y-4">
        <div className="flex flex-col lg:flex-row lg:items-center justify-between gap-3">
          <form onSubmit={handleSearchSubmit} className="flex items-center gap-2 w-full lg:max-w-md">
            <div className="relative flex-1">
              <Search className="w-4 h-4 text-gray-400 absolute left-3 top-1/2 -translate-y-1/2" />
              <input
                type="search"
                value={searchInput}
                onChange={(e) => setSearchInput(e.target.value)}
                placeholder="Search by name or email..."
                aria-label="Search users by name or email"
                data-testid="user-search-input"
                className="w-full pl-9 pr-3 py-2 text-xs border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
              />
            </div>
            <button
              type="submit"
              data-testid="user-search-submit"
              className="px-3.5 py-2 text-xs font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition focus:outline-none focus:ring-2 focus:ring-rose-500"
            >
              Search
            </button>
          </form>

          <div className="flex flex-wrap items-center gap-2">
            {(['', 'Student', 'Faculty', 'Legal'] as const).map((r) => (
              <button
                key={r || 'ALL'}
                type="button"
                onClick={() => handleRoleFilterChange(r)}
                data-testid={`role-filter-${r || 'ALL'}`}
                className={`px-3 py-1.5 rounded-xl text-xs font-semibold border transition focus:outline-none focus:ring-2 focus:ring-rose-500 ${
                  roleFilter === r
                    ? 'bg-rose-600 text-white border-rose-600'
                    : 'bg-white text-gray-700 border-gray-200 hover:bg-gray-50'
                }`}
              >
                {r || 'All Users'}
              </button>
            ))}

            {roleFilter === 'Legal' && (
              <select
                aria-label="Filter Legal classification"
                data-testid="classification-filter"
                value={classificationFilter}
                onChange={(e) => handleClassificationChange(e.target.value as '' | LegalClassification)}
                className="px-3 py-1.5 rounded-xl text-xs font-semibold bg-amber-50 text-amber-900 border border-amber-200 focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value="">All Legal</option>
                <option value="INTERNAL">Internal Legal</option>
                <option value="EXTERNAL">External Legal</option>
              </select>
            )}
          </div>
        </div>
      </section>

      {/* Error State */}
      {loadError && (
        <div
          role="alert"
          data-testid="users-load-error"
          className="bg-rose-50 border border-rose-200 rounded-2xl p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-rose-800"
        >
          <div className="flex items-center gap-2">
            <AlertCircle className="w-4 h-4 text-rose-600 shrink-0" />
            <span>{loadError}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadPage()}
            className="self-start sm:self-auto inline-flex items-center gap-1.5 px-3 py-1.5 font-semibold text-rose-800 bg-white border border-rose-300 hover:bg-rose-100 rounded-lg transition"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            <span>Retry</span>
          </button>
        </div>
      )}

      {/* User Directory Table (Desktop/Tablet) & Cards (Mobile) */}
      <section className="bg-white rounded-2xl border border-gray-200 shadow-sm overflow-hidden">
        {loading ? (
          <div className="py-12 text-center text-xs text-gray-500" data-testid="users-loading">
            Loading portal users from PostgreSQL...
          </div>
        ) : users.length === 0 ? (
          <div className="py-12 text-center space-y-2" data-testid="users-empty">
            <Users className="w-8 h-8 text-gray-300 mx-auto" />
            <p className="text-xs font-medium text-gray-500">
              No portal users found matching the current filters.
            </p>
          </div>
        ) : (
          <>
            {/* Desktop / Tablet Table */}
            <div className="hidden md:block overflow-x-auto">
              <table className="w-full text-left text-xs text-gray-600">
                <thead className="bg-gray-50 text-gray-700 uppercase font-semibold border-b border-gray-200">
                  <tr>
                    <th className="px-4 py-3">Name</th>
                    <th className="px-4 py-3">Email</th>
                    <th className="px-4 py-3">Role</th>
                    <th className="px-4 py-3">Legal Classification</th>
                    <th className="px-4 py-3">Status</th>
                    <th className="px-4 py-3">Created</th>
                    <th className="px-4 py-3 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-gray-100">
                  {users.map((u) => (
                    <tr key={u.id} className="hover:bg-gray-50/70 transition">
                      <td className="px-4 py-3 font-bold text-gray-900">{u.fullName}</td>
                      <td className="px-4 py-3 font-mono text-gray-600">{u.email}</td>
                      <td className="px-4 py-3">
                        <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-semibold border border-slate-200">
                          {u.roles.join(', ')}
                        </span>
                      </td>
                      <td className="px-4 py-3">
                        {u.legalClassification ? (
                          <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold border border-amber-200">
                            {u.legalClassification}
                          </span>
                        ) : (
                          <span className="text-gray-400">—</span>
                        )}
                      </td>
                      <td className="px-4 py-3">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <StatusBadge status={u.status} size="sm" />
                          {u.mustChangePassword && (
                            <span className="px-2 py-0.5 rounded-full text-[10px] font-semibold bg-amber-100 text-amber-800 border border-amber-200">
                              Password Reset Pending
                            </span>
                          )}
                        </div>
                      </td>
                      <td className="px-4 py-3 text-gray-500">
                        {new Date(u.createdAt).toLocaleDateString()}
                      </td>
                      <td className="px-4 py-3 text-right">
                        <div className="inline-flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setSelectedUser(u)}
                            data-testid={`view-user-${u.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-rose-700 bg-rose-50 hover:bg-rose-100 rounded-lg border border-rose-200 transition focus:outline-none focus:ring-2 focus:ring-rose-500"
                          >
                            <Eye className="w-3.5 h-3.5" />
                            <span>Details</span>
                          </button>
                          <button
                            type="button"
                            onClick={() => openEditModal(u)}
                            data-testid={`edit-user-${u.id}`}
                            className="inline-flex items-center gap-1 px-2.5 py-1.5 text-xs font-semibold text-gray-700 bg-gray-50 hover:bg-gray-100 rounded-lg border border-gray-200 transition focus:outline-none focus:ring-2 focus:ring-rose-500"
                          >
                            <Pencil className="w-3.5 h-3.5" />
                            <span>Edit</span>
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            {/* Mobile Card List */}
            <div className="md:hidden divide-y divide-gray-100">
              {users.map((u) => (
                <div key={u.id} className="p-4 space-y-2 text-xs">
                  <div className="flex items-start justify-between gap-2">
                    <div className="min-w-0">
                      <p className="font-bold text-gray-900 truncate">{u.fullName}</p>
                      <p className="font-mono text-gray-500 truncate">{u.email}</p>
                    </div>
                    <StatusBadge status={u.status} size="sm" />
                  </div>
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="px-2 py-0.5 rounded-full bg-slate-100 text-slate-800 font-semibold">
                      {u.roles.join(', ')}
                    </span>
                    {u.legalClassification && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-50 text-amber-800 font-semibold border border-amber-200">
                        {u.legalClassification}
                      </span>
                    )}
                    {u.mustChangePassword && (
                      <span className="px-2 py-0.5 rounded-full bg-amber-100 text-amber-800 font-semibold">
                        Password Reset Pending
                      </span>
                    )}
                  </div>
                  <div className="flex items-center justify-between pt-1">
                    <span className="text-gray-400">Created {new Date(u.createdAt).toLocaleDateString()}</span>
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        onClick={() => setSelectedUser(u)}
                        className="px-2.5 py-1 font-semibold text-rose-700 bg-rose-50 rounded-lg border border-rose-200"
                      >
                        Details
                      </button>
                      <button
                        type="button"
                        onClick={() => openEditModal(u)}
                        className="px-2.5 py-1 font-semibold text-gray-700 bg-gray-50 rounded-lg border border-gray-200"
                      >
                        Edit
                      </button>
                    </div>
                  </div>
                </div>
              ))}
            </div>
          </>
        )}

        {/* Server-Side Pagination Bar */}
        <div className="px-4 py-3 bg-gray-50/70 border-t border-gray-100 flex flex-col sm:flex-row sm:items-center justify-between gap-3 text-xs text-gray-600">
          <div className="flex items-center gap-3">
            <span data-testid="users-total-count">
              Total: <strong>{totalCount}</strong> user{totalCount === 1 ? '' : 's'}
            </span>
            <label className="inline-flex items-center gap-1.5">
              <span>Per page:</span>
              <select
                aria-label="Users per page"
                value={limit}
                onChange={(e) => {
                  setLimit(Number(e.target.value));
                  setOffset(0);
                }}
                className="px-2 py-1 border border-gray-300 rounded-lg bg-white text-xs focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <option value={10}>10</option>
                <option value={25}>25</option>
                <option value={50}>50</option>
              </select>
            </label>
          </div>

          <div className="flex items-center gap-2">
            <span data-testid="users-page-indicator">
              Page {currentPage} of {totalPages}
            </span>
            <button
              type="button"
              disabled={offset === 0 || loading}
              onClick={() => setOffset(Math.max(0, offset - limit))}
              aria-label="Previous page"
              data-testid="users-prev-page"
              className="p-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 disabled:opacity-40 transition"
            >
              <ChevronLeft className="w-4 h-4" />
            </button>
            <button
              type="button"
              disabled={offset + limit >= totalCount || loading}
              onClick={() => setOffset(offset + limit)}
              aria-label="Next page"
              data-testid="users-next-page"
              className="p-1.5 rounded-lg border border-gray-200 bg-white hover:bg-gray-100 disabled:opacity-40 transition"
            >
              <ChevronRight className="w-4 h-4" />
            </button>
          </div>
        </div>
      </section>

      {/* User Details Dialog */}
      {selectedUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="user-details-title"
          data-testid="user-details-dialog"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <h2 id="user-details-title" className="text-base font-bold text-gray-900">
                User Account Details
              </h2>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                aria-label="Close user details"
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <dl className="space-y-2.5">
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500 font-medium">Name</dt>
                <dd className="font-bold text-gray-900 text-right">{selectedUser.fullName}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500 font-medium">Email</dt>
                <dd className="font-mono text-gray-800 text-right break-all">{selectedUser.email}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500 font-medium">Institutional Role</dt>
                <dd className="font-semibold text-gray-900 text-right">{selectedUser.roles.join(', ')}</dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500 font-medium">Legal Classification</dt>
                <dd className="font-semibold text-gray-900 text-right">
                  {selectedUser.legalClassification || 'Not Applicable'}
                </dd>
              </div>
              <div className="flex justify-between gap-2 items-center">
                <dt className="text-gray-500 font-medium">Account Status</dt>
                <dd><StatusBadge status={selectedUser.status} size="sm" /></dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500 font-medium">First-Login Password Reset</dt>
                <dd className="font-semibold text-gray-900">
                  {selectedUser.mustChangePassword ? 'Required' : 'Completed'}
                </dd>
              </div>
              <div className="flex justify-between gap-2">
                <dt className="text-gray-500 font-medium">Created</dt>
                <dd className="text-gray-700">{new Date(selectedUser.createdAt).toLocaleString()}</dd>
              </div>
            </dl>

            <div className="pt-2 flex justify-end gap-2 border-t border-gray-100">
              <button
                type="button"
                onClick={() => openEditModal(selectedUser)}
                data-testid="details-edit-user-btn"
                className="px-4 py-2 font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl transition"
              >
                Edit User
              </button>
              <button
                type="button"
                onClick={() => setSelectedUser(null)}
                className="px-4 py-2 font-semibold text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition"
              >
                Close
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Add Legal Officer Provisioning Dialog */}
      {showProvisionModal && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="provision-legal-title"
          data-testid="provision-legal-dialog"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-lg w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 id="provision-legal-title" className="text-base font-bold text-gray-900">
                  Add Legal Officer
                </h2>
                <p className="text-gray-500 mt-0.5">
                  Provision an Internal or External Legal account with a temporary password.
                </p>
              </div>
              <button
                type="button"
                onClick={closeProvisionModal}
                aria-label="Close Add Legal Officer dialog"
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl flex items-start gap-2.5 text-amber-900">
              <ShieldAlert className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <p>
                The temporary password is not stored in plaintext or retrievable later. Communicate it securely to the Legal Officer outside the portal; they will be required to change it on first login.
              </p>
            </div>

            <form onSubmit={handleProvisionSubmit} className="space-y-3.5">
              <div>
                <label htmlFor="prov-classification" className="block font-semibold text-gray-700 mb-1">
                  Legal Classification *
                </label>
                <select
                  id="prov-classification"
                  data-testid="prov-classification-select"
                  value={provClassification}
                  onChange={(e) => setProvClassification(e.target.value as LegalClassification)}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
                >
                  <option value="INTERNAL">INTERNAL (Parul University IPR Cell)</option>
                  <option value="EXTERNAL">EXTERNAL (External Patent Counsel)</option>
                </select>
              </div>

              <div>
                <label htmlFor="prov-full-name" className="block font-semibold text-gray-700 mb-1">
                  Full Name *
                </label>
                <input
                  id="prov-full-name"
                  type="text"
                  required
                  value={provFullName}
                  onChange={(e) => setProvFullName(e.target.value)}
                  placeholder="e.g. Adv. Meera Deshmukh"
                  data-testid="prov-fullname-input"
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
                />
              </div>

              <div>
                <label htmlFor="prov-email" className="block font-semibold text-gray-700 mb-1">
                  Email Address *
                </label>
                <input
                  id="prov-email"
                  type="email"
                  required
                  value={provEmail}
                  onChange={(e) => setProvEmail(e.target.value)}
                  placeholder={
                    provClassification === 'INTERNAL'
                      ? 'name@paruluniversity.ac.in'
                      : 'counsel@lawfirm.com'
                  }
                  data-testid="prov-email-input"
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
                />
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label htmlFor="prov-temp-password" className="block font-semibold text-gray-700 mb-1">
                    Temporary Password *
                  </label>
                  <input
                    id="prov-temp-password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={provTempPassword}
                    onChange={(e) => setProvTempPassword(e.target.value)}
                    data-testid="prov-password-input"
                    className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
                  />
                </div>
                <div>
                  <label htmlFor="prov-confirm-password" className="block font-semibold text-gray-700 mb-1">
                    Confirm Temporary Password *
                  </label>
                  <input
                    id="prov-confirm-password"
                    type="password"
                    required
                    autoComplete="new-password"
                    value={provConfirmPassword}
                    onChange={(e) => setProvConfirmPassword(e.target.value)}
                    data-testid="prov-confirm-input"
                    className="w-full px-3 py-2 border border-gray-300 rounded-xl focus:outline-none focus:ring-2 focus:ring-rose-500/20 focus:border-rose-600"
                  />
                </div>
              </div>

              {provisionError && (
                <div
                  role="alert"
                  data-testid="provision-error"
                  className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{provisionError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={closeProvisionModal}
                  className="px-4 py-2 font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={provisioning}
                  data-testid="provision-submit-btn"
                  className="px-4 py-2 font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-sm disabled:opacity-50 transition"
                >
                  {provisioning ? 'Provisioning...' : 'Provision Legal Officer'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Edit User Account Dialog */}
      {editingUser && (
        <div
          role="dialog"
          aria-modal="true"
          aria-labelledby="edit-user-title"
          data-testid="edit-user-dialog"
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-sm flex items-center justify-center p-4"
        >
          <div className="bg-white rounded-2xl max-w-md w-full p-6 shadow-2xl border border-gray-100 space-y-4 text-xs">
            <div className="flex items-center justify-between border-b border-gray-100 pb-3">
              <div>
                <h2 id="edit-user-title" className="text-base font-bold text-gray-900">
                  Edit User Account
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5 break-all">
                  {editingUser.fullName} ({editingUser.email})
                </p>
              </div>
              <button
                type="button"
                onClick={closeEditModal}
                aria-label="Close edit user dialog"
                className="p-1 text-gray-400 hover:text-gray-600 rounded-lg focus:outline-none focus:ring-2 focus:ring-rose-500"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleEditUserSubmit} className="space-y-4">
              <div>
                <label htmlFor="edit-role-select" className="block font-semibold text-gray-700 mb-1">
                  Institutional Role
                </label>
                <select
                  id="edit-role-select"
                  data-testid="edit-role-select"
                  value={editRole}
                  onChange={(e) => {
                    const nextRole = e.target.value as PortalRole;
                    setEditRole(nextRole);
                    setConfirmingEdit(false);
                    if (nextRole === 'Legal') {
                      setEditClassification(editingUser.legalClassification || 'INTERNAL');
                    } else {
                      setEditClassification('');
                    }
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                >
                  <option value="Student">Student</option>
                  <option value="Faculty">Faculty</option>
                  <option value="Legal">Legal</option>
                  <option value="Administrator">Administrator</option>
                </select>
              </div>

              {editRole === 'Legal' && (
                <div>
                  <label htmlFor="edit-classification-select" className="block font-semibold text-gray-700 mb-1">
                    Legal Classification
                  </label>
                  <select
                    id="edit-classification-select"
                    data-testid="edit-classification-select"
                    value={editClassification}
                    onChange={(e) => {
                      setEditClassification(e.target.value as LegalClassification);
                      setConfirmingEdit(false);
                    }}
                    className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                  >
                    <option value="INTERNAL">INTERNAL (University Legal Cell)</option>
                    <option value="EXTERNAL">EXTERNAL (Outside IP Counsel)</option>
                  </select>
                  <p className="mt-1 text-[11px] text-gray-500">
                    Both Internal and External Legal accounts remain restricted to explicitly assigned disclosures.
                  </p>
                </div>
              )}

              <div>
                <label htmlFor="edit-status-select" className="block font-semibold text-gray-700 mb-1">
                  Account Status
                </label>
                <select
                  id="edit-status-select"
                  data-testid="edit-status-select"
                  value={editStatus}
                  onChange={(e) => {
                    setEditStatus(e.target.value as AccountStatus);
                    setConfirmingEdit(false);
                  }}
                  className="w-full px-3 py-2 border border-gray-300 rounded-xl bg-white focus:outline-none focus:ring-2 focus:ring-rose-500"
                >
                  <option value="ACTIVE">ACTIVE (Full permitted portal access)</option>
                  <option value="SUSPENDED">SUSPENDED (Temporary administrative hold)</option>
                  <option value="DEACTIVATED">DEACTIVATED (Account disabled, history preserved)</option>
                </select>
              </div>

              {confirmingEdit && (
                <div
                  role="alert"
                  data-testid="edit-confirm-box"
                  className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-amber-900 space-y-1"
                >
                  <p className="font-semibold flex items-center gap-1.5">
                    <ShieldAlert className="w-4 h-4 text-amber-700 shrink-0" />
                    <span>Confirm Sensitive Account Update</span>
                  </p>
                  <p className="text-[11px]">
                    Changing institutional role, Legal classification, or account status will immediately revoke all active sessions for {editingUser.email} and record an audit event.
                  </p>
                </div>
              )}

              {editError && (
                <div
                  role="alert"
                  data-testid="edit-user-error"
                  className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-rose-700 flex items-center gap-2"
                >
                  <AlertCircle className="w-4 h-4 shrink-0" />
                  <span>{editError}</span>
                </div>
              )}

              <div className="flex justify-end gap-2 pt-3 border-t border-gray-100">
                <button
                  type="button"
                  onClick={closeEditModal}
                  className="px-4 py-2 font-medium text-gray-700 bg-gray-100 hover:bg-gray-200 rounded-xl transition"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={updatingUser}
                  data-testid={confirmingEdit ? 'edit-confirm-submit-btn' : 'edit-submit-btn'}
                  className="px-4 py-2 font-semibold text-white bg-rose-600 hover:bg-rose-700 rounded-xl shadow-sm disabled:opacity-50 transition"
                >
                  {updatingUser
                    ? 'Saving...'
                    : confirmingEdit
                    ? 'Confirm & Apply Update'
                    : 'Review & Update'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </PortalShell>
  );
}
