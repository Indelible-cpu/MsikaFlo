import { useState, useRef, useEffect } from 'react';
import { useNavigate } from 'react-router-dom';
import { useAuthStore, unsubscribeAllListeners } from '../store/authStore';
import { useSettingsStore } from '../store/settingsStore';
import { useBranchStore } from '../store/branchStore';
import { Camera, Settings as SettingsIcon, User, Briefcase, Upload, Users, KeyRound, Trash2, Plus, Eye, EyeOff, ShieldCheck, Download, RefreshCw, AlertTriangle, Loader2, Lock, CheckCircle2, Edit2, Ban, BellRing, UserX, UserCheck, ShoppingBag, ExternalLink, Copy, PiggyBank, ChevronRight, ArrowLeft, Database, Printer, CreditCard, Landmark, Layers } from 'lucide-react';
import { toast } from 'sonner';
import { db, tenantCollection, auth, clearFirestoreCacheAndReload } from '../lib/firebase';
import { collection, getDocs, getDocsFromServer, writeBatch } from 'firebase/firestore';
import { IS_SAAS_ENABLED, SAAS_API_URL, getTenantContext, tenantDocPath, tenantStorageKey } from '../lib/tenantContext';
import { getSubscriptionBannerState, hasFeature } from '../lib/entitlements';
import { uploadTenantMedia, clearTenantProductMediaCache } from '../services/mediaService';
import MediaImage from '../components/MediaImage';
import AuditLogs from '../components/AuditLogs';
import ProfilePhotoModal from '../components/ProfilePhotoModal';
import { useAuditStore } from '../store/auditStore';
import { clearEmbeddingCache } from '../hooks/useEmbeddingPrewarm';
import { Sparkles, Fingerprint } from 'lucide-react';
import { listPasskeys, registerPasskey, removePasskey, passkeysAvailable, getDeviceBiometricInfo } from '../utils/passkeys';
import {
  requestPushPermission,
  getPushPermissionState,
  getUserNotificationPrefs,
  updateUserNotificationPrefs,
  dispatchSalePushNotification,
  type NotificationPreferences,
} from '../utils/pushNotifications';

export default function Settings() {
  const { 
    user, token, updateProfile, users, resetPassword, addUser, deleteUser, updateUser, warnUser, loadUsers, passwordRequests, approvePasswordRequest, rejectPasswordRequest
  } = useAuthStore();
  const { addLog } = useAuditStore();
  const settings = useSettingsStore();
  const { updateSettings } = settings;
  const { branches, loadBranches } = useBranchStore();
  const navigate = useNavigate();
  const tenantCtx = getTenantContext();
  const subBanner = getSubscriptionBannerState();
  const storefrontPath = IS_SAAS_ENABLED && tenantCtx?.slug ? `/s/${tenantCtx.slug}` : '/store';
  const isAdmin = user?.role === 'ADMIN';

  type SettingsSectionId =
    | 'profile'
    | 'branding'
    | 'storefront'
    | 'savings'
    | 'stationery'
    | 'wholesale'
    | 'mraTax'
    | 'notifications'
    | 'users'
    | 'security'
    | 'data'
    | 'audit';

  const [activeSection, setActiveSection] = useState<SettingsSectionId | null>(() => {
    const params = new URLSearchParams(window.location.search);
    const sec = params.get('section') as SettingsSectionId | null;
    const valid: SettingsSectionId[] = [
      'profile', 'branding', 'storefront', 'savings', 'stationery', 'wholesale', 'mraTax', 'notifications', 'users', 'security', 'data', 'audit'
    ];
    return sec && valid.includes(sec) ? sec : null;
  });

  const [registeredPasskeys, setRegisteredPasskeys] = useState<any[]>([]);
  const [passkeyBusy, setPasskeyBusy] = useState(false);
  const refreshPasskeys = async () => {
    if (!token || !passkeysAvailable()) return;
    try { setRegisteredPasskeys(await listPasskeys(token)); }
    catch (error: any) { toast.error(error?.message || 'Could not load passkeys.'); }
  };
  useEffect(() => {
    if (activeSection === 'profile') refreshPasskeys();
  }, [activeSection, token]);

  const handleSelectSection = (sectionId: SettingsSectionId | null) => {
    setActiveSection(sectionId);
    const url = new URL(window.location.href);
    if (sectionId) {
      url.searchParams.set('section', sectionId);
    } else {
      url.searchParams.delete('section');
    }
    window.history.replaceState({}, '', url.toString());
    window.scrollTo({ top: 0, behavior: 'smooth' });
  };

  useEffect(() => {
    if (isAdmin) {
      loadUsers();
      loadBranches();
    }
  }, [isAdmin, loadUsers, loadBranches]);

  const [pushPermission, setPushPermission] = useState(getPushPermissionState());
  const [isRequestingPush, setIsRequestingPush] = useState(false);
  const [isSendingTestPush, setIsSendingTestPush] = useState(false);
  const [notifPrefs, setNotifPrefs] = useState<NotificationPreferences>(() => getUserNotificationPrefs(user));

  useEffect(() => {
    setPushPermission(getPushPermissionState());
    setNotifPrefs(getUserNotificationPrefs(user));
  }, [user]);

  const handleEnablePush = async () => {
    if (!user?.id) return;
    setIsRequestingPush(true);
    try {
      const result = await requestPushPermission(user.id);
      setPushPermission(getPushPermissionState());
      if (result.success) {
        toast.success('Push notifications enabled successfully!', {
          description: 'You will now receive alerts for sales even when MsikaFlo is closed or locked.',
        });
      } else {
        toast.error(result.error || 'Failed to enable push notifications');
      }
    } finally {
      setIsRequestingPush(false);
    }
  };

  const handleTogglePref = async (key: keyof NotificationPreferences) => {
    if (!user?.id) return;
    const updated = { ...notifPrefs, [key]: !notifPrefs[key] };
    setNotifPrefs(updated);
    try {
      await updateUserNotificationPrefs(user.id, updated);
      toast.success('Notification preferences updated');
    } catch {
      toast.error('Failed to update notification preferences');
    }
  };

  const handleSendTestPush = async () => {
    setIsSendingTestPush(true);
    try {
      await dispatchSalePushNotification({
        type: 'SALE',
        invoiceNumber: 'INV-TEST',
        cashierName: 'System Test',
        amount: 45000,
        paymentMethod: 'Cash',
        currency: settings.currency || 'MWK',
      });
      toast.success('Test notification dispatched!', {
        description: 'Check your notifications bar or lock screen.',
      });
    } catch {
      toast.error('Failed to dispatch test notification');
    } finally {
      setIsSendingTestPush(false);
    }
  };

  const [profileForm, setProfileForm] = useState({ name: user?.name || '', profilePic: user?.profilePic || '' });
  const [showProfilePhotoModal, setShowProfilePhotoModal] = useState(false);

  useEffect(() => {
    if (user) {
      setProfileForm({ name: user.name || '', profilePic: user.profilePic || '' });
    }
  }, [user?.name, user?.profilePic]);
  const [taxRateInput, setTaxRateInput] = useState<string | number>(settings.taxRate ?? 0);

  useEffect(() => {
    setTaxRateInput(settings.taxRate ?? 0);
  }, [settings.taxRate]);

  const [brandForm, setBrandForm] = useState({ 
    companyName: settings.companyName,
    currency: settings.currency || 'MWK',
    address: settings.address, 
    phone: settings.phone, 
    email: settings.email, 
    taxNumber: settings.taxNumber,
    airtelNumber: settings.airtelNumber || '',
    mpambaNumber: settings.mpambaNumber || '',
    nbsDetails: settings.nbsDetails || '',
    nbmDetails: settings.nbmDetails || ''
  });

  useEffect(() => {
    setBrandForm({
      companyName: settings.companyName,
      currency: settings.currency || 'MWK',
      address: settings.address, 
      phone: settings.phone, 
      email: settings.email, 
      taxNumber: settings.taxNumber,
      airtelNumber: settings.airtelNumber || '',
      mpambaNumber: settings.mpambaNumber || '',
      nbsDetails: settings.nbsDetails || '',
      nbmDetails: settings.nbmDetails || ''
    });
  }, [
    settings.companyName,
    settings.currency,
    settings.address,
    settings.phone,
    settings.email,
    settings.taxNumber,
    settings.airtelNumber,
    settings.mpambaNumber,
    settings.nbsDetails,
    settings.nbmDetails,
  ]);

  const [securityForm, setSecurityForm] = useState<{
    autoLockEnabled: boolean;
    workTimeStart: string;
    workTimeEnd: string;
    idleLockMinutes: number | string;
  }>({
    autoLockEnabled: settings.autoLockEnabled || false,
    workTimeStart: settings.workTimeStart || '08:00',
    workTimeEnd: settings.workTimeEnd || '20:00',
    idleLockMinutes: settings.idleLockMinutes || 10
  });

  useEffect(() => {
    setSecurityForm({
      autoLockEnabled: settings.autoLockEnabled || false,
      workTimeStart: settings.workTimeStart || '08:00',
      workTimeEnd: settings.workTimeEnd || '20:00',
      idleLockMinutes: settings.idleLockMinutes || 10
    });
  }, [settings.autoLockEnabled, settings.workTimeStart, settings.workTimeEnd, settings.idleLockMinutes]);

  const [storefrontForm, setStorefrontForm] = useState<{
    storefrontEnabled: boolean;
    storefrontWhatsApp: string;
    storefrontBanner: string;
    storefrontDeliveryFee: number | string;
    storefrontMinOrder: number | string;
    storefrontAbout: string;
  }>({
    storefrontEnabled: settings.storefrontEnabled ?? true,
    storefrontWhatsApp: settings.storefrontWhatsApp || settings.phone || '+265 999 123 456',
    storefrontBanner: settings.storefrontBanner || '',
    storefrontDeliveryFee: settings.storefrontDeliveryFee ?? 2500,
    storefrontMinOrder: settings.storefrontMinOrder ?? 0,
    storefrontAbout: settings.storefrontAbout || '',
  });

  useEffect(() => {
    setStorefrontForm({
      storefrontEnabled: settings.storefrontEnabled ?? true,
      storefrontWhatsApp: settings.storefrontWhatsApp || settings.phone || '+265 999 123 456',
      storefrontBanner: settings.storefrontBanner || '',
      storefrontDeliveryFee: settings.storefrontDeliveryFee ?? 2500,
      storefrontMinOrder: settings.storefrontMinOrder ?? 0,
      storefrontAbout: settings.storefrontAbout || '',
    });
  }, [
    settings.storefrontEnabled,
    settings.storefrontWhatsApp,
    settings.storefrontBanner,
    settings.storefrontDeliveryFee,
    settings.storefrontMinOrder,
    settings.storefrontAbout,
  ]);

  const handleStorefrontSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const deliveryFee = storefrontForm.storefrontDeliveryFee === '' ? 0 : (parseFloat(String(storefrontForm.storefrontDeliveryFee)) || 0);
      const minOrder = storefrontForm.storefrontMinOrder === '' ? 0 : (parseFloat(String(storefrontForm.storefrontMinOrder)) || 0);
      await updateSettings({
        ...storefrontForm,
        storefrontDeliveryFee: Math.max(0, deliveryFee),
        storefrontMinOrder: Math.max(0, minOrder),
      });
      toast.success('WhatsApp Storefront settings saved!');
      handleSelectSection(null);
    } catch (err: any) {
      toast.error('Failed to save storefront settings');
    }
  };

  const [savingsForm, setSavingsForm] = useState<{
    dailySavingsEnabled: boolean;
    dailySavingsPercentage: number | string;
    dailySavingsPurpose: string;
    servingReminderMinutes: number | string;
  }>({
    dailySavingsEnabled: settings.dailySavingsEnabled ?? true,
    dailySavingsPercentage: settings.dailySavingsPercentage ?? 10,
    dailySavingsPurpose: settings.dailySavingsPurpose || 'Business Reserve & Emergency Fund',
    servingReminderMinutes: settings.servingReminderMinutes ?? 10,
  });

  useEffect(() => {
    setSavingsForm({
      dailySavingsEnabled: settings.dailySavingsEnabled ?? true,
      dailySavingsPercentage: settings.dailySavingsPercentage ?? 10,
      dailySavingsPurpose: settings.dailySavingsPurpose || 'Business Reserve & Emergency Fund',
      servingReminderMinutes: settings.servingReminderMinutes ?? 10,
    });
  }, [settings.dailySavingsEnabled, settings.dailySavingsPercentage, settings.dailySavingsPurpose, settings.servingReminderMinutes]);

  const handleSavingsSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const parsedPct = parseFloat(String(savingsForm.dailySavingsPercentage));
      const pct = savingsForm.dailySavingsPercentage === '' || Number.isNaN(parsedPct) ? 10 : parsedPct;
      const reminderMins = savingsForm.servingReminderMinutes === '' ? 10 : (parseInt(String(savingsForm.servingReminderMinutes), 10) || 10);
      await updateSettings({
        ...savingsForm,
        dailySavingsPercentage: Math.max(0, Math.min(100, pct)),
        servingReminderMinutes: Math.max(1, Math.min(60, reminderMins)),
      });
      toast.success('Daily Savings & Reserve settings saved!');
      handleSelectSection(null);
    } catch (err: any) {
      toast.error('Failed to save savings settings');
    }
  };

  // User management state
  const [resetTarget, setResetTarget] = useState<string | null>(null);
  const [newPassword, setNewPassword] = useState('');
  const [showNewPw, setShowNewPw] = useState(false);
  const [showAddUser, setShowAddUser] = useState(false);
  const [newUserForm, setNewUserForm] = useState({ name: '', email: '', password: '', role: 'CASHIER' as 'ADMIN' | 'CASHIER' | 'MANAGER', branchId: 'main' });
  const [showAddPw, setShowAddPw] = useState(false);

  // Edit user state
  const [editTarget, setEditTarget] = useState<typeof users[0] | null>(null);
  const [editForm, setEditForm] = useState<{ name: string; role: 'ADMIN' | 'CASHIER' | 'MANAGER'; branchId: string; isActive: boolean; isSuspended: boolean }>({ name: '', role: 'CASHIER', branchId: 'main', isActive: true, isSuspended: false });
  const [isSavingEdit, setIsSavingEdit] = useState(false);

  // Warn user state
  const [warnTarget, setWarnTarget] = useState<typeof users[0] | null>(null);
  const [warnMessage, setWarnMessage] = useState('');
  const [isSendingWarn, setIsSendingWarn] = useState(false);

  const fileInputRef = useRef<HTMLInputElement>(null);

  // Data Reset State
  const todayIso = new Date().toISOString().slice(0, 10);
  const [showResetModal, setShowResetModal] = useState(false);
  const [resetScope, setResetScope] = useState<'range' | 'all'>('all');
  const [resetStartDate, setResetStartDate] = useState(todayIso);
  const [resetStartTime, setResetStartTime] = useState('00:00');
  const [resetEndDate, setResetEndDate] = useState(todayIso);
  const [resetEndTime, setResetEndTime] = useState('23:59');
  const [autoBackupBeforeReset, setAutoBackupBeforeReset] = useState(true);
  const [resetConfirmText, setResetConfirmText] = useState('');
  const [resetOptions, setResetOptions] = useState({
    sales: true,
    expenses: true,
    inventory: true,
    auditLogs: true,
    onlineOrders: true,
    employees: true,
    stationeryServices: true,
    mraPayments: true,
    storefrontAnalytics: true,
  });
  const [isResetting, setIsResetting] = useState(false);
  const [salesCleanupBeforeDate, setSalesCleanupBeforeDate] = useState(`${new Date().getFullYear()}-01-01`);
  const [salesCleanupPreview, setSalesCleanupPreview] = useState<{ eligibleCount: number; protectedCreditCount: number; undatedCount: number; scanLimitReached: boolean } | null>(null);
  const [salesCleanupBusy, setSalesCleanupBusy] = useState(false);
  const [salesCleanupBackupConfirmed, setSalesCleanupBackupConfirmed] = useState(false);
  const [salesCleanupConfirmText, setSalesCleanupConfirmText] = useState('');


  // Backup Export / Import State
  const [isExportingBackup, setIsExportingBackup] = useState(false);
  const [isImportingBackup, setIsImportingBackup] = useState(false);
  const [backupRestorePreview, setBackupRestorePreview] = useState<{
    fileName: string;
    parsed: Record<string, any>;
    businessName: string;
    exportedAt: string;
    counts: { products: number; sales: number; expenses: number; employees: number; branches: number };
    hasCaches: boolean;
  } | null>(null);

  const handleProfileSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      await updateProfile(profileForm.name, profileForm.profilePic);
      showSuccess('Profile updated and synced to all devices!');
      handleSelectSection(null);
    } catch (err: any) {
      toast.error('Failed to save profile');
    }
  };

  const handleSecuritySave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const idleMins = securityForm.idleLockMinutes === '' ? 10 : (parseInt(String(securityForm.idleLockMinutes), 10) || 10);
      await updateSettings({
        ...securityForm,
        idleLockMinutes: Math.max(1, Math.min(60, idleMins)),
      });
      showSuccess('Security settings saved!');
      handleSelectSection(null);
    } catch (err: any) {
      if (err.message === 'OFFLINE_QUEUED') {
        toast.warning('Offline', { description: 'Security settings saved locally and will sync when online.' });
        handleSelectSection(null);
      } else {
        toast.error('Failed to save security settings');
      }
    }
  };

  const handleBrandSave = async (e: React.FormEvent) => {
    e.preventDefault();
    try {
      const taxRateVal = taxRateInput === '' ? 0 : (parseFloat(String(taxRateInput)) || 0);
      await updateSettings({
        ...brandForm,
        taxRate: taxRateVal,
      });
      showSuccess('Company branding & payment details saved!');
      handleSelectSection(null);
    } catch (err: any) {
      if (err.message === 'OFFLINE_QUEUED') {
        toast.warning('Offline', { description: 'Settings saved locally and will sync when online.' });
        handleSelectSection(null);
      } else {
        toast.error('Failed to save settings', { description: err.message });
      }
    }
  };

  const handleLogoUpload = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (file) {
      const reader = new FileReader();
      reader.onloadend = async () => {
        try {
          const mediaRef = await uploadTenantMedia(reader.result as string, 'logos', `company_logo_${Date.now()}`, 400);
          await updateSettings({ companyLogo: mediaRef });
          showSuccess('Company logo updated!');
        } catch (err: any) {
          if (err.message === 'OFFLINE_QUEUED') {
            toast.warning('Offline', { description: 'Logo saved locally and will sync when online.' });
          } else {
            toast.error('Failed to update logo', { description: err.message || 'Please try again.' });
          }
        }
      };
      reader.readAsDataURL(file);
    }
  };

  const handleResetPassword = async () => {
    if (!resetTarget || !newPassword.trim()) return;
    if (checkPasswordStrength(newPassword).score < 3) {
      toast.error('Password is too weak. Please use a stronger password.');
      return;
    }
    try {
      const targetUser = users.find(u => u.id === resetTarget);
      await resetPassword(resetTarget, newPassword.trim());
      addLog('PASSWORD_RESET', `Admin "${user?.name}" reset the password for user "${targetUser?.name || resetTarget}".`);
      setResetTarget(null);
      setNewPassword('');
      showSuccess('Password reset successfully!');
    } catch (err: any) {
      toast.error(err.message || 'Failed to reset password.');
    }
  };

  const checkPasswordStrength = (pw: string) => {
    let score = 0;
    if (!pw) return { score, text: '', color: 'bg-gray-200' };
    if (pw.length > 5) score += 1;
    if (/[a-z]/.test(pw) && /[A-Z]/.test(pw)) score += 1;
    if (/\d/.test(pw)) score += 1;
    if (/[^A-Za-z0-9]/.test(pw)) score += 1;
    
    if (pw.length < 6) return { score: 0, text: 'Too short (min 6 chars)', color: 'bg-red-500' };
    if (score <= 1) return { score, text: 'Weak', color: 'bg-red-500' };
    if (score === 2) return { score, text: 'Fair', color: 'bg-amber-500' };
    if (score === 3) return { score, text: 'Good', color: 'bg-blue-500' };
    return { score, text: 'Strong', color: 'bg-green-500' };
  };

  const handleAddUser = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newUserForm.name || !newUserForm.email || !newUserForm.password) return;
    if (checkPasswordStrength(newUserForm.password).score < 3) {
      toast.error('Password is too weak. Please use a stronger password.');
      return;
    }
    
    try {
      await addUser(newUserForm);
      const addedName = newUserForm.name;
      addLog('USER_CREATED', `Admin "${user?.name}" created user "${addedName}" (${newUserForm.email}) with role ${newUserForm.role}.`);
      setNewUserForm({ name: '', email: '', password: '', role: 'CASHIER', branchId: 'main' });
      setShowAddUser(false);
      showSuccess(`User "${addedName}" added successfully!`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to add user. Please check the email and try again.');
    }
  };

  const handleDeleteUser = (userId: string, name: string) => {
    if (userId === user?.id) { toast.error('You cannot delete your own account.'); return; }
    toast(`Delete user "${name}"?`, {
      description: 'This cannot be undone.',
      action: { label: 'Delete', onClick: () => {
        deleteUser(userId);
        addLog('USER_DELETED', `Admin "${user?.name}" deleted user "${name}" (ID: ${userId}).`);
        toast.success(`User "${name}" deleted.`);
      }},
      cancel: { label: 'Cancel', onClick: () => {} },
    });
  };

  const openEditUser = (u: typeof users[0]) => {
    setEditTarget(u);
    setEditForm({ name: u.name, role: u.role as 'ADMIN' | 'CASHIER' | 'MANAGER', branchId: u.branchId || 'main', isActive: u.isActive !== false, isSuspended: u.isSuspended === true });
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editTarget) return;
    setIsSavingEdit(true);
    try {
      // Find the branch name for audit log readability
      const branchName = branches.find(b => b.id === editForm.branchId)?.name || editForm.branchId;
      await updateUser(editTarget.id, {
        name: editForm.name.trim(),
        role: editForm.role,
        branchId: editForm.branchId,
        isActive: editForm.isActive,
        isSuspended: editForm.isSuspended,
      });
      addLog('USER_UPDATED', `Admin "${user?.name}" updated user "${editTarget.name}" -> name: "${editForm.name}", role: ${editForm.role}, branch: ${branchName}, active: ${editForm.isActive}.`);
      toast.success(`User "${editForm.name}" updated successfully!`);
      setEditTarget(null);
    } catch (err: any) {
      toast.error(err.message || 'Failed to update user.');
    } finally {
      setIsSavingEdit(false);
    }
  };

  const openWarnUser = (u: typeof users[0]) => {
    setWarnTarget(u);
    setWarnMessage('');
  };

  const handleSendWarn = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!warnTarget || !warnMessage.trim()) return;
    setIsSendingWarn(true);
    try {
      await warnUser(warnTarget.id, warnMessage.trim());
      addLog('USER_WARNED', `Admin "${user?.name}" issued a warning to "${warnTarget.name}": "${warnMessage.trim()}".`);
      toast.success(`Warning sent to "${warnTarget.name}".`);
      setWarnTarget(null);
      setWarnMessage('');
    } catch (err: any) {
      toast.error(err.message || 'Failed to send warning.');
    } finally {
      setIsSendingWarn(false);
    }
  };

  const handleSuspend = async (u: typeof users[0]) => {
    if (u.id === user?.id) { toast.error('You cannot suspend your own account.'); return; }
    try {
      await updateUser(u.id, { isSuspended: true, isActive: false });
      addLog('USER_SUSPENDED', `Admin "${user?.name}" suspended user "${u.name}".`);
      toast.success(`User "${u.name}" has been suspended.`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to suspend user.');
    }
  };

  const handleActivate = async (u: typeof users[0]) => {
    try {
      await updateUser(u.id, { isSuspended: false, isActive: true });
      addLog('USER_ACTIVATED', `Admin "${user?.name}" activated user "${u.name}".`);
      toast.success(`User "${u.name}" is now active.`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to activate user.');
    }
  };

  const handleDeactivate = async (u: typeof users[0]) => {
    if (u.id === user?.id) { toast.error('You cannot deactivate your own account.'); return; }
    try {
      await updateUser(u.id, { isActive: false, isSuspended: false });
      addLog('USER_DEACTIVATED', `Admin "${user?.name}" deactivated user "${u.name}".`);
      toast.success(`User "${u.name}" has been deactivated.`);
    } catch (err: any) {
      toast.error(err.message || 'Failed to deactivate user.');
    }
  };

  const handleExportData = async () => {
    setIsExportingBackup(true);
    try {
      if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser && typeof navigator !== 'undefined' && navigator.onLine) {
        try {
          const idToken = await auth.currentUser.getIdToken();
          const res = await fetch(`${SAAS_API_URL}/v1/tenant/export`, {
            headers: { Authorization: `Bearer ${idToken}` },
          });
          if (res.ok) {
            const blob = await res.blob();
            const url = URL.createObjectURL(blob);
            const a = document.createElement('a');
            a.href = url;
            const slugPart = tenantCtx?.slug || 'shop';
            a.download = `MsikaFlo_Backup_${slugPart}_${new Date().toISOString().split('T')[0]}.json`;
            document.body.appendChild(a);
            a.click();
            a.remove();
            setTimeout(() => URL.revokeObjectURL(url), 1000);
            showSuccess('Full cloud backup exported successfully!');
            return;
          }
        } catch {
          // Fall back to local snapshot if API unreachable
        }
      }

      const [{ useProductStore }, { useSaleStore, useExpenseStore, useEmployeeStore }] = await Promise.all([
        import('../store/cartStore'),
        import('../store/dataStore'),
      ]);

      const cacheKeys = [
        'jef-auth-storage',
        'msikaflo-settings-cache',
        'msikaflo-products-cache',
        'msikaflo-cached-sales',
        'msikaflo_offline_sales_backup',
        'msikaflo_offline_ops_queue',
        'jef-cart-storage',
      ];
      const caches: Record<string, string | null> = {};
      for (const k of cacheKeys) {
        caches[k] = localStorage.getItem(tenantStorageKey(k));
      }

      const payload = {
        formatVersion: 2,
        exportedAt: new Date().toISOString(),
        tenantId: tenantCtx?.tenantId || 'legacy',
        businessName: settings.companyName,
        records: {
          settings: useSettingsStore.getState(),
          branches: useBranchStore.getState().branches,
          products: useProductStore.getState().products,
          sales: useSaleStore.getState().sales,
          expenses: useExpenseStore.getState().expenses,
          employees: useEmployeeStore.getState().employees,
        },
        caches,
      };
      const blob = new Blob([JSON.stringify(payload, null, 2)], { type: 'application/json' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `MsikaFlo_Backup_${new Date().toISOString().split('T')[0]}.json`;
      a.click();
      setTimeout(() => URL.revokeObjectURL(url), 1000);
      showSuccess('Backup exported successfully!');
    } catch (e) {
      console.error('Export failed:', e);
      toast.error('Failed to export data');
    } finally {
      setIsExportingBackup(false);
    }
  };

  const handleImportData = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;
    e.target.value = '';

    const reader = new FileReader();
    reader.onload = (event) => {
      try {
        const parsed = JSON.parse(event.target?.result as string);
        const cols = parsed?.collections || {};
        const recs = parsed?.records || {};
        const counts = {
          products: Array.isArray(cols.products) ? cols.products.length : Array.isArray(recs.products) ? recs.products.length : 0,
          sales: Array.isArray(cols.sales) ? cols.sales.length : Array.isArray(recs.sales) ? recs.sales.length : 0,
          expenses: Array.isArray(cols.expenses) ? cols.expenses.length : Array.isArray(recs.expenses) ? recs.expenses.length : 0,
          employees: Array.isArray(cols.employees) ? cols.employees.length : Array.isArray(recs.employees) ? recs.employees.length : 0,
          branches: Array.isArray(cols.branches) ? cols.branches.length : Array.isArray(recs.branches) ? recs.branches.length : 0,
        };
        const hasCaches = Boolean(parsed?.caches || parsed?.['jef-data-storage']);
        const hasCloudRecords = counts.products + counts.sales + counts.expenses + counts.employees + counts.branches > 0 || Boolean(cols.settings || recs.settings);
        if (!hasCaches && !hasCloudRecords) {
          toast.error('No valid backup records found in this JSON file.');
          return;
        }
        const businessName = String(
          parsed?.tenant?.businessName ||
          parsed?.businessName ||
          cols.settings?.[0]?.companyName ||
          recs.settings?.companyName ||
          settings.companyName ||
          'Business Backup',
        );
        const exportedAt = parsed?.exportedAt ? new Date(parsed.exportedAt).toLocaleString() : 'Unknown';
        setBackupRestorePreview({
          fileName: file.name,
          parsed,
          businessName,
          exportedAt,
          counts,
          hasCaches,
        });
      } catch {
        toast.error('Invalid backup JSON file.');
      }
    };
    reader.readAsText(file);
  };

  const confirmRestoreUploadedBackup = async () => {
    if (!backupRestorePreview) return;
    setIsImportingBackup(true);
    try {
      const { parsed } = backupRestorePreview;

      if (IS_SAAS_ENABLED && SAAS_API_URL && auth.currentUser) {
        const idToken = await auth.currentUser.getIdToken();
        const res = await fetch(`${SAAS_API_URL}/v1/tenant/restore-backup`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({ backup: parsed }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json.error || 'Failed to restore backup to cloud.');
        }

        if (parsed?.caches && typeof parsed.caches === 'object') {
          for (const [baseKey, rawVal] of Object.entries(parsed.caches)) {
            if (typeof rawVal === 'string') {
              localStorage.setItem(tenantStorageKey(baseKey), rawVal);
            }
          }
        }
        toast.success(`Restored ${json.restoredDocs ?? 0} record(s) to cloud! Reloading...`);
        setBackupRestorePreview(null);
        setTimeout(() => window.location.reload(), 1200);
        return;
      }

      if (parsed?.caches && typeof parsed.caches === 'object') {
        for (const [baseKey, rawVal] of Object.entries(parsed.caches)) {
          if (typeof rawVal === 'string') {
            localStorage.setItem(tenantStorageKey(baseKey), rawVal);
          }
        }
      } else {
        const legacyKeys = ['jef-auth-storage', 'jef-data-storage', 'jef-settings-storage'];
        for (const k of legacyKeys) {
          if (typeof parsed?.[k] === 'string') {
            localStorage.setItem(tenantStorageKey(k), parsed[k]);
          }
        }
      }

      toast.success('Backup restored locally! Reloading...');
      setBackupRestorePreview(null);
      setTimeout(() => window.location.reload(), 1200);
    } catch (err: any) {
      toast.error(err?.message || 'Failed to restore backup.');
      setIsImportingBackup(false);
    }
  };

  const handlePreviewSalesCleanup = async () => {
    if (!/^\d{4}-\d{2}-\d{2}$/.test(salesCleanupBeforeDate)) {
      toast.error('Choose a valid cutoff date.');
      return;
    }
    if (!IS_SAAS_ENABLED || !SAAS_API_URL || !auth.currentUser) {
      toast.error('Historical sales cleanup is available only for an online SaaS workspace.');
      return;
    }
    setSalesCleanupBusy(true);
    try {
      const idToken = await auth.currentUser.getIdToken(true);
      const res = await fetch(`${SAAS_API_URL}/v1/tenant/sales-cleanup?beforeDate=${encodeURIComponent(salesCleanupBeforeDate)}`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Could not inspect historical sales.');
      setSalesCleanupPreview({
        eligibleCount: Number(json.eligibleCount || 0),
        protectedCreditCount: Number(json.protectedCreditCount || 0),
        undatedCount: Number(json.undatedCount || 0),
        scanLimitReached: Boolean(json.scanLimitReached),
      });
      setSalesCleanupBackupConfirmed(false);
      setSalesCleanupConfirmText('');
    } catch (err: any) {
      toast.error(err?.message || 'Could not inspect historical sales.');
    } finally {
      setSalesCleanupBusy(false);
    }
  };

  const handleDownloadCleanupBackup = async () => {
    if (!IS_SAAS_ENABLED || !SAAS_API_URL || !auth.currentUser || !navigator.onLine) {
      toast.error('An active internet connection and signed-in SaaS session are required for a full cloud backup.');
      return;
    }
    setIsExportingBackup(true);
    try {
      const idToken = await auth.currentUser.getIdToken(true);
      const res = await fetch(`${SAAS_API_URL}/v1/tenant/export`, {
        headers: { Authorization: `Bearer ${idToken}` },
      });
      if (!res.ok) {
        const json = await res.json().catch(() => ({}));
        throw new Error(json?.error || 'Cloud backup export failed. No sales have been deleted.');
      }
      const blob = await res.blob();
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `MsikaFlo_Backup_${tenantCtx?.slug || 'shop'}_${new Date().toISOString().slice(0, 10)}.json`;
      document.body.appendChild(a);
      a.click();
      a.remove();
      window.setTimeout(() => URL.revokeObjectURL(url), 1000);
      toast.success('Full cloud backup download started. Save it somewhere safe before confirming cleanup.');
    } catch (err: any) {
      toast.error(err?.message || 'Could not download a full cloud backup.');
    } finally {
      setIsExportingBackup(false);
    }
  };

  const handleBulkSalesCleanup = async () => {
    if (!salesCleanupPreview || salesCleanupPreview.eligibleCount <= 0) return;
    if (!salesCleanupBackupConfirmed) {
      toast.error('Download and safely store a full backup before continuing.');
      return;
    }
    if (salesCleanupConfirmText.trim().toUpperCase() !== 'DELETE') {
      toast.error('Type DELETE to confirm permanent deletion.');
      return;
    }
    const queue = (await import('../store/syncQueueStore')).useSyncQueueStore.getState();
    if (queue.isSyncing || queue.pendingCount > 0 || queue.pendingOpsCount > 0 || queue.pendingSales.length > 0) {
      toast.error('Sync all pending sales and offline operations before cleanup. Nothing has been deleted.');
      return;
    }
    if (!IS_SAAS_ENABLED || !SAAS_API_URL || !auth.currentUser || !navigator.onLine) {
      toast.error('An active internet connection and signed-in SaaS session are required.');
      return;
    }

    setSalesCleanupBusy(true);
    try {
      const idToken = await auth.currentUser.getIdToken(true);
      const res = await fetch(`${SAAS_API_URL}/v1/tenant/sales-cleanup`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Authorization: `Bearer ${idToken}`,
        },
        body: JSON.stringify({
          beforeDate: salesCleanupBeforeDate,
          backupConfirmed: true,
          confirmKeyword: 'DELETE',
          expectedEligibleCount: salesCleanupPreview.eligibleCount,
        }),
      });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json?.error || 'Historical sales cleanup failed.');
      const [{ clearLocalSalesCache, useCreditStore }] = await Promise.all([import('../store/dataStore')]);
      unsubscribeAllListeners();
      clearLocalSalesCache();
      useCreditStore.setState({ credits: [], isLoading: false });
      toast.success(`Deleted ${Number(json.deletedCount || 0).toLocaleString()} historical sale(s). Outstanding credit sales were preserved.`);
      setSalesCleanupPreview(null);
      setSalesCleanupConfirmText('');
      setSalesCleanupBackupConfirmed(false);
      window.setTimeout(() => window.location.reload(), 700);
    } catch (err: any) {
      toast.error(err?.message || 'Historical sales cleanup failed.');
    } finally {
      setSalesCleanupBusy(false);
    }
  };

  const handleFactoryReset = () => {
    setResetConfirmText('');
    setResetScope('all');
    setResetOptions({
      sales: true,
      expenses: true,
      inventory: true,
      auditLogs: true,
      onlineOrders: true,
      employees: true,
      stationeryServices: true,
      mraPayments: true,
      storefrontAnalytics: true,
    });
    setShowResetModal(true);
  };

  const executeReset = async () => {
    if (resetConfirmText.trim().toUpperCase() !== 'DELETE') {
      toast.error('Type DELETE to confirm permanent deletion.');
      return;
    }

    let startMs = 0;
    let endMs = Number.MAX_SAFE_INTEGER;
    if (resetScope === 'range') {
      if (!resetStartDate || !resetEndDate) {
        toast.error('Please select both From and To dates.');
        return;
      }
      startMs = new Date(`${resetStartDate}T${resetStartTime || '00:00'}:00`).getTime();
      endMs = new Date(`${resetEndDate}T${resetEndTime || '23:59'}:59.999`).getTime();
      if (!Number.isFinite(startMs) || !Number.isFinite(endMs) || startMs > endMs) {
        toast.error('Start date/time must be before end date/time.');
        return;
      }
    }

    setIsResetting(true);
    try {
      if (autoBackupBeforeReset) {
        await handleExportData();
      }

      const isRange = resetScope === 'range';
      let totalDeleted = 0;
      const purgedTargets: string[] = [];

      if (IS_SAAS_ENABLED && SAAS_API_URL) {
        if (typeof navigator !== 'undefined' && !navigator.onLine) {
          throw new Error('Internet connection is required to permanently reset your cloud shop database.');
        }
        if (!auth.currentUser) {
          throw new Error('Please sign in online before resetting your shop database.');
        }
        const idToken = await auth.currentUser.getIdToken(true);
        const res = await fetch(`${SAAS_API_URL}/v1/tenant/reset-data`, {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            Authorization: `Bearer ${idToken}`,
          },
          body: JSON.stringify({
            confirmKeyword: resetConfirmText.trim().toUpperCase(),
            scope: resetScope,
            startMs,
            endMs,
            options: resetOptions,
          }),
        });
        const json = await res.json().catch(() => ({}));
        if (!res.ok) {
          throw new Error(json?.error || 'Failed to delete selected data from server.');
        }
        totalDeleted = Number(json.deletedCount || 0);
        if (Array.isArray(json.purgedTargets)) {
          purgedTargets.push(...json.purgedTargets);
        }
      } else {
        const resolveRecordTs = (data: Record<string, any>): number => {
          if (typeof data.createdAt === 'number' && data.createdAt > 0) return data.createdAt;
          if (typeof data.timestamp === 'number' && data.timestamp > 0) return data.timestamp;
          const dateStr = typeof data.date === 'string' && data.date
            ? data.date
            : (typeof data.paymentDate === 'string' && data.paymentDate ? data.paymentDate : '');
          if (dateStr) {
            const parsed = new Date(`${dateStr}T${data.time || '12:00'}:00`).getTime();
            if (Number.isFinite(parsed)) return parsed;
          }
          return 0;
        };

        const batchDeleteDocs = async (colName: string, filterByRange: boolean): Promise<number> => {
          const ref = tenantCollection(colName);
          const snap = await getDocsFromServer(ref).catch(() => getDocs(ref));
          const targetDocs = filterByRange
            ? snap.docs.filter((d) => {
                const ts = resolveRecordTs(d.data() as Record<string, any>);
                return ts >= startMs && ts <= endMs;
              })
            : snap.docs;

          for (let i = 0; i < targetDocs.length; i += 450) {
            const b = writeBatch(db);
            targetDocs.slice(i, i + 450).forEach((d) => b.delete(d.ref));
            await b.commit();
          }
          return targetDocs.length;
        };

        if (resetOptions.sales) {
          const count = (await batchDeleteDocs('sales', isRange)) + (await batchDeleteDocs('credits', isRange));
          totalDeleted += count;
          purgedTargets.push(`sales (${count})`);
          if (!isRange && user?.id) {
            const heldRef = collection(db, tenantDocPath('users', user.id), 'heldCarts');
            const heldSnap = await getDocsFromServer(heldRef).catch(() => getDocs(heldRef));
            for (let i = 0; i < heldSnap.docs.length; i += 450) {
              const b = writeBatch(db);
              heldSnap.docs.slice(i, i + 450).forEach((d) => b.delete(d.ref));
              await b.commit();
            }
          }
        }
        if (resetOptions.expenses) {
          const count = await batchDeleteDocs('expenses', isRange);
          totalDeleted += count;
          purgedTargets.push(`expenses (${count})`);
        }
        if (resetOptions.onlineOrders) {
          const count = await batchDeleteDocs('onlineOrders', isRange);
          totalDeleted += count;
          purgedTargets.push(`onlineOrders (${count})`);
        }
        if (resetOptions.mraPayments) {
          const count = await batchDeleteDocs('mraPayments', isRange);
          totalDeleted += count;
          purgedTargets.push(`mraPayments (${count})`);
        }
        if (resetOptions.inventory && !isRange) {
          const count = (await batchDeleteDocs('products', false)) + (await batchDeleteDocs('inventoryMovements', false));
          totalDeleted += count;
          purgedTargets.push(`products (${count})`);
        }
        if (resetOptions.stationeryServices && !isRange) {
          const count = await batchDeleteDocs('stationeryServices', false);
          totalDeleted += count;
          purgedTargets.push(`stationeryServices (${count})`);
        }
        if (resetOptions.storefrontAnalytics && !isRange) {
          const count = await batchDeleteDocs('storefrontAnalytics', false);
          totalDeleted += count;
          purgedTargets.push(`storefrontAnalytics (${count})`);
        }
        if (resetOptions.employees && !isRange) {
          const empRef = tenantCollection('employees');
          const empSnap = await getDocsFromServer(empRef).catch(() => getDocs(empRef));
          for (const empDoc of empSnap.docs) {
            for (const sub of ['advanceHistory', 'salaryHistory']) {
              const subRef = collection(db, tenantDocPath('employees', empDoc.id), sub);
              const subSnap = await getDocsFromServer(subRef).catch(() => getDocs(subRef));
              for (let i = 0; i < subSnap.docs.length; i += 450) {
                const b = writeBatch(db);
                subSnap.docs.slice(i, i + 450).forEach((d) => b.delete(d.ref));
                await b.commit();
              }
            }
          }
          for (let i = 0; i < empSnap.docs.length; i += 450) {
            const b = writeBatch(db);
            empSnap.docs.slice(i, i + 450).forEach((d) => b.delete(d.ref));
            await b.commit();
          }
          totalDeleted += empSnap.docs.length;
          purgedTargets.push(`employees (${empSnap.docs.length})`);
        }
        if (resetOptions.auditLogs) {
          const count = await batchDeleteDocs('auditLogs', isRange);
          totalDeleted += count;
          purgedTargets.push(`auditLogs (${count})`);
        }

        await updateSettings({ lastDataClearDate: Date.now() }).catch(() => {});
        if (!resetOptions.auditLogs) {
          await addLog(
            'DATA_PURGED',
            `Permanently deleted [${purgedTargets.join(', ')}] (${isRange ? `${resetStartDate} ${resetStartTime} to ${resetEndDate} ${resetEndTime}` : 'ALL TIME'})`,
          );
        }
      }

      // Stop all active Firestore snapshot listeners BEFORE wiping local caches & IndexedDB
      // so no background snapshot or debounced storage write can resurrect deleted records.
      unsubscribeAllListeners();

      // Clear in-memory Zustand stores and all localStorage caches so stale data never reappears after reload
      const [
        { clearLocalSalesCache, useCreditStore, useExpenseStore, useEmployeeStore },
        { useProductStore, useCartStore },
        { useStationeryStore },
        { useMraPaymentStore },
        { useSyncQueueStore, getOfflineOps, removeOfflineOps },
      ] = await Promise.all([
        import('../store/dataStore'),
        import('../store/cartStore'),
        import('../store/stationeryStore'),
        import('../store/mraStore'),
        import('../store/syncQueueStore'),
      ]);

      if (resetOptions.sales) {
        clearLocalSalesCache();
        useCreditStore.setState({ credits: [], isLoading: false });
        if (!isRange) {
          localStorage.removeItem(tenantStorageKey('msikaflo_offline_sales_backup'));
          localStorage.removeItem(tenantStorageKey('msikaflo_offline_stock_conflicts'));
          localStorage.removeItem('msikaflo_offline_sales_backup');
          localStorage.removeItem('msikaflo_offline_stock_conflicts');
          localStorage.removeItem(tenantStorageKey('jef-data-storage'));
          localStorage.removeItem('jef-data-storage');
          useCartStore.getState().clearCart();
          useCartStore.setState({ heldCarts: [] });
          useCartStore.persist.clearStorage();
          localStorage.removeItem(tenantStorageKey('jef-cart-storage'));
          localStorage.removeItem('jef-cart-storage');
          useSyncQueueStore.getState().setPendingSales([]);
        }
      }
      if (!isRange && (resetOptions.sales || resetOptions.expenses)) {
        const queuedOps = getOfflineOps();
        const opIdsToRemove = queuedOps
          .filter((op) =>
            (resetOptions.sales && (op.type === 'CREDIT_REPAYMENT' || op.type === 'SALE_STATUS_UPDATE')) ||
            (resetOptions.expenses && op.type === 'EXPENSE_CREATE'),
          )
          .map((op) => op.id);
        if (opIdsToRemove.length > 0) {
          removeOfflineOps(opIdsToRemove);
        }
        if (resetOptions.sales && resetOptions.expenses) {
          localStorage.removeItem(tenantStorageKey('msikaflo_offline_ops_queue'));
          localStorage.removeItem('msikaflo_offline_ops_queue');
        }
        useSyncQueueStore.getState().recalculatePending();
      }
      if (resetOptions.expenses) {
        useExpenseStore.setState({ expenses: [], isLoading: false });
      }
      if (resetOptions.inventory && !isRange) {
        useProductStore.getState().setProducts([]);
        useProductStore.persist.clearStorage();
        localStorage.removeItem(tenantStorageKey('msikaflo-products-cache'));
        localStorage.removeItem('msikaflo-products-cache');
        await Promise.all([
          clearEmbeddingCache().catch(() => {}),
          clearTenantProductMediaCache().catch(() => {}),
        ]);
      }
      if (resetOptions.stationeryServices && !isRange) {
        useStationeryStore.setState({ services: [] });
        useStationeryStore.persist.clearStorage();
        localStorage.removeItem(tenantStorageKey('msikaflo-stationery-cache'));
        localStorage.removeItem('msikaflo-stationery-cache');
      }
      if (resetOptions.employees && !isRange) {
        useEmployeeStore.setState({ employees: [], isLoading: false });
      }
      if (resetOptions.mraPayments) {
        useMraPaymentStore.setState({ payments: [], isLoading: false });
      }
      if (resetOptions.auditLogs) {
        useAuditStore.setState({ logs: [] });
      }
      if (resetOptions.storefrontAnalytics && !isRange) {
        for (const key of Object.keys(localStorage)) {
          if (key.startsWith('msika_visitor_last_date')) {
            localStorage.removeItem(key);
          }
        }
      }

      toast.success(`Deleted ${totalDeleted} record(s) successfully. Reloading...`);
      setTimeout(() => {
        void clearFirestoreCacheAndReload().catch(() => window.location.reload());
      }, 250);
    } catch (err: any) {
      console.error(err);
      toast.error(err?.message || 'Failed to delete selected data');
      setIsResetting(false);
    }
  };

  const showSuccess = (msg: string) => toast.success(msg);

  interface CategoryItem {
    id: SettingsSectionId;
    title: string;
    description: string;
    icon: React.ReactNode;
    iconBg: string;
    badge?: string;
    badgeColor?: string;
    visible: boolean;
  }

  interface CategoryGroup {
    groupTitle: string;
    items: CategoryItem[];
  }

  const categoryGroups: CategoryGroup[] = [
    {
      groupTitle: 'General & Account',
      items: [
        {
          id: 'profile',
          title: 'Personal Profile',
          description: 'Your profile information',
          icon: <User size={20} className="text-blue-600" />,
          iconBg: 'bg-blue-50 text-blue-600 border border-blue-100',
          badge: user?.role,
          badgeColor: 'bg-blue-50 text-blue-700 border border-blue-200',
          visible: true,
        },
      ],
    },
    {
      groupTitle: 'Store & Business Operations',
      items: [
        {
          id: 'branding',
          title: 'Company Branding & Tax',
          description: 'Business identity and tax settings',
          icon: <Briefcase size={20} className="text-amber-600" />,
          iconBg: 'bg-amber-50 text-amber-600 border border-amber-100',
          badge: brandForm.currency || 'MWK',
          badgeColor: 'bg-amber-50 text-amber-800 border border-amber-200 font-bold',
          visible: isAdmin,
        },
        {
          id: 'storefront',
          title: 'WhatsApp Storefront & Online Catalog',
          description: 'Online store and ordering',
          icon: <ShoppingBag size={20} className="text-emerald-600" />,
          iconBg: 'bg-emerald-50 text-emerald-600 border border-emerald-100',
          badge: storefrontForm.storefrontEnabled ? 'Enabled' : 'Disabled',
          badgeColor: storefrontForm.storefrontEnabled ? 'bg-emerald-50 text-emerald-800 border border-emerald-200' : 'bg-gray-100 text-gray-600',
          visible: isAdmin && hasFeature('storefrontEnabled'),
        },
        {
          id: 'savings',
          title: 'Daily Savings Target & Reserves',
          description: 'Savings and reserve settings',
          icon: <PiggyBank size={20} className="text-teal-600" />,
          iconBg: 'bg-teal-50 text-teal-600 border border-teal-100',
          badge: savingsForm.dailySavingsEnabled ? `${savingsForm.dailySavingsPercentage}% Target` : 'Paused',
          badgeColor: savingsForm.dailySavingsEnabled ? 'bg-teal-50 text-teal-800 border border-teal-200 font-bold' : 'bg-gray-100 text-gray-600',
          visible: isAdmin,
        },
        {
          id: 'stationery',
          title: 'Services & Stationery Modules',
          description: 'Enable or disable services across POS, Inventory & Storefront',
          icon: <Printer size={20} className="text-blue-600" />,
          iconBg: 'bg-blue-50 text-blue-600 border border-blue-100',
          badge: settings.servicesEnabled === false
            ? 'Off'
            : (hasFeature('stationeryEnabled') && settings.stationeryServicesEnabled !== false ? 'Enabled' : 'Services Only'),
          badgeColor: settings.servicesEnabled === false
            ? 'bg-gray-100 text-gray-600'
            : 'bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold',
          visible: isAdmin,
        },
        {
          id: 'wholesale',
          title: 'Wholesale & Dual Pricing',
          description: 'Enable or disable wholesale selling mode and dual pricing',
          icon: <Layers size={20} className="text-indigo-600" />,
          iconBg: 'bg-indigo-50 text-indigo-600 border border-indigo-100',
          badge: settings.wholesaleEnabled === true ? 'Enabled' : 'Disabled',
          badgeColor: settings.wholesaleEnabled === true ? 'bg-indigo-50 text-indigo-800 border border-indigo-200 font-bold' : 'bg-gray-100 text-gray-600',
          visible: isAdmin,
        },
        {
          id: 'mraTax',
          title: 'MRA Tax Payment Tracking',
          description: 'Track monthly & annual MRA tax remittances',
          icon: <Landmark size={20} className="text-amber-600" />,
          iconBg: 'bg-amber-50 text-amber-600 border border-amber-100',
          badge: settings.mraTaxEnabled === true ? 'Enabled' : 'Disabled',
          badgeColor: settings.mraTaxEnabled === true ? 'bg-emerald-50 text-emerald-800 border border-emerald-200 font-bold' : 'bg-gray-100 text-gray-600',
          visible: isAdmin,
        },
      ],
    },
    {
      groupTitle: 'Staff & Security',
      items: [
        {
          id: 'notifications',
          title: 'Real-Time Push Notifications',
          description: 'Sale and order alert settings',
          icon: <BellRing size={20} className="text-violet-600" />,
          iconBg: 'bg-violet-50 text-violet-600 border border-violet-100',
          visible: (isAdmin || user?.role === 'MANAGER') && hasFeature('pushNotificationsEnabled'),
        },
        {
          id: 'users',
          title: 'Users & Staff Access',
          description: 'Staff accounts and access control',
          icon: <Users size={20} className="text-sky-600" />,
          iconBg: 'bg-sky-50 text-sky-600 border border-sky-100',
          badge: `${users.length} staff`,
          badgeColor: 'bg-sky-50 text-sky-800 border border-sky-200',
          visible: isAdmin,
        },
        {
          id: 'security',
          title: 'System Security & Auto-Lock',
          description: 'Operating hours and automatic idle lock',
          icon: <Lock size={20} className="text-rose-600" />,
          iconBg: 'bg-rose-50 text-rose-600 border border-rose-100',
          badge: securityForm.autoLockEnabled ? 'Auto-Lock On' : 'Off',
          badgeColor: securityForm.autoLockEnabled ? 'bg-rose-50 text-rose-800 border border-rose-200' : 'bg-gray-100 text-gray-600',
          visible: isAdmin,
        },
      ],
    },
    {
      groupTitle: 'Data Management & Auditing',
      items: [
        {
          id: 'data',
          title: 'System Data & Backup',
          description: 'Backup, restore, and data reset',
          icon: <Database size={20} className="text-slate-600" />,
          iconBg: 'bg-slate-100 text-slate-700 border border-slate-200',
          visible: isAdmin,
        },
        {
          id: 'audit',
          title: 'Audit Logs',
          description: 'System activity and audit trail',
          icon: <ShieldCheck size={20} className="text-cyan-700" />,
          iconBg: 'bg-cyan-50 text-cyan-700 border border-cyan-100',
          visible: isAdmin,
        },
      ],
    },
  ];

  const currentCategory = categoryGroups
    .flatMap((g) => g.items)
    .find((item) => item.id === activeSection);


  // â”€â”€â”€ Helpers for Section-level rendering â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
  const renderSectionContent = () => {
    switch (activeSection) {
      case 'profile':
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gray-50 p-4 border-b font-bold text-gray-700 flex items-center gap-2">
              <User size={18} /> Personal Profile
            </div>
            <form onSubmit={handleProfileSave} className="p-6 space-y-4">
              <div className="flex items-center gap-6 pb-4 border-b mb-4">
                <div 
                  onClick={() => setShowProfilePhotoModal(true)}
                  className="cursor-pointer group relative"
                  title="Click to view or change profile photo"
                >
                  {profileForm.profilePic ? (
                    <MediaImage src={profileForm.profilePic} alt="Profile" className="w-16 h-16 object-cover rounded-full shadow-sm group-hover:ring-2 group-hover:ring-primary transition" />
                  ) : (
                    <div className="w-16 h-16 bg-gray-100 rounded-full flex items-center justify-center text-gray-400 group-hover:ring-2 group-hover:ring-primary transition">
                      <User size={24} />
                    </div>
                  )}
                  <div className="absolute inset-0 bg-black/30 rounded-full opacity-0 group-hover:opacity-100 flex items-center justify-center text-white transition">
                    <Camera size={18} />
                  </div>
                </div>
                <div>
                  <h3 className="text-sm font-bold text-gray-700 mb-1">Profile Picture</h3>
                  <button
                    type="button"
                    onClick={() => setShowProfilePhotoModal(true)}
                    className="text-sm bg-gray-100 border hover:bg-gray-200 text-gray-700 px-3 py-1.5 rounded flex items-center gap-1.5 transition cursor-pointer font-medium"
                  >
                    <Upload size={14} /> View / Change Photo
                  </button>
                </div>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Full Name</label>
                <input type="text" value={profileForm.name} onChange={e => setProfileForm(f => ({ ...f, name: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Email (Login)</label>
                <input type="email" value={user?.email || ''} disabled className="w-full p-2.5 border rounded-lg bg-gray-100 text-gray-500 cursor-not-allowed" />
                <p className="text-xs text-gray-400 mt-1">Contact an administrator to change your login email.</p>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Role</label>
                <input type="text" value={user?.role || ''} disabled className="w-full p-2.5 border rounded-lg bg-gray-100 text-gray-500 cursor-not-allowed" />
              </div>
              <button type="submit" className="w-full bg-primary text-white font-bold py-2.5 rounded-lg hover:bg-blue-700 transition active:scale-95">Save Profile</button>
            </form>

            <div className="p-6 border-t bg-gray-50/40 space-y-4">
              <div className="flex items-center gap-2 text-gray-800 font-bold">
                <KeyRound size={18} /> Biometric Sign-in
              </div>
              <p className="text-sm text-gray-600">
                Register this device's biometrics or screen-lock PIN to sign into your personal account instantly without typing your password.
              </p>

              {!hasFeature('passkeysEnabled') ? (
                <p className="text-sm text-indigo-700 bg-indigo-50 border border-indigo-200 rounded-lg p-3">
                  Biometric passkey sign-in is available on Professional and Enterprise plans.
                </p>
              ) : !passkeysAvailable() ? (
                <p className="text-sm text-amber-700 bg-amber-50 border border-amber-200 rounded-lg p-3">
                  Passkey service is not configured yet. Password sign-in remains available.
                </p>
              ) : (
                <>
                  {/* Single Biometric Registration Button */}
                  <div className="pt-1">
                    <button
                      type="button"
                      disabled={passkeyBusy || !token}
                      onClick={async () => {
                        setPasskeyBusy(true);
                        try {
                          const device = getDeviceBiometricInfo();
                          await registerPasskey(token!, device.defaultDeviceName);
                          toast.success('Biometric registered successfully on this device.');
                          await refreshPasskeys();
                        } catch (error: any) {
                          toast.error(error?.message || 'Biometric registration failed.');
                        } finally {
                          setPasskeyBusy(false);
                        }
                      }}
                      className="flex items-center justify-between w-full p-3.5 bg-white border border-emerald-200 hover:border-emerald-400 hover:bg-emerald-50/30 rounded-xl transition cursor-pointer shadow-xs disabled:opacity-50 text-left"
                    >
                      <div className="flex items-center gap-3">
                        <span className="p-2.5 rounded-xl bg-emerald-100 text-emerald-700">
                          <Fingerprint size={20} />
                        </span>
                        <div>
                          <span className="font-bold text-xs sm:text-sm text-gray-900 block">
                            Add Biometrics
                          </span>
                          <span className="text-[11px] text-gray-500">
                            Sensor, Touch ID, or PIN
                          </span>
                        </div>
                      </div>
                      <span className="text-xs font-semibold text-emerald-700 bg-emerald-50 border border-emerald-200 px-2.5 py-1 rounded-lg">
                        {passkeyBusy ? 'Registering...' : '+ Set Up'}
                      </span>
                    </button>
                  </div>
                  {/* Registered Devices List */}
                  <div className="space-y-2 pt-1">
                    <div className="text-[11px] font-bold uppercase tracking-wider text-gray-500">
                      Registered Devices ({registeredPasskeys.length})
                    </div>
                    {registeredPasskeys.map((item: any) => {
                      return (
                        <div key={item.credential_id} className="flex items-center justify-between gap-3 border rounded-xl p-3 bg-white shadow-xs">
                          <div className="flex items-center gap-3">
                            <span className="p-2 rounded-lg bg-emerald-50 text-emerald-700">
                              <Fingerprint size={18} />
                            </span>
                            <div>
                              <div className="flex items-center gap-2">
                                <p className="text-xs sm:text-sm font-bold text-gray-800">{item.device_name || 'Registered device'}</p>
                                <span className="text-[10px] font-bold px-2 py-0.5 rounded-full border bg-emerald-50 text-emerald-700 border-emerald-200">
                                  Biometric
                                </span>
                              </div>
                              <p className="text-[11px] text-gray-400">Added {item.created_at ? new Date(item.created_at * 1000).toLocaleDateString() : 'previously'}</p>
                            </div>
                          </div>
                          <button
                            type="button"
                            disabled={passkeyBusy}
                            onClick={async () => {
                              setPasskeyBusy(true);
                              try {
                                await removePasskey(token!, item.credential_id);
                                toast.success('Device removed.');
                                await refreshPasskeys();
                              } catch (error: any) {
                                toast.error(error?.message || 'Could not remove device.');
                              } finally {
                                setPasskeyBusy(false);
                              }
                            }}
                            className="text-red-600 hover:bg-red-50 border border-red-200 rounded-lg px-2.5 py-1 text-xs font-semibold disabled:opacity-50 cursor-pointer"
                          >
                            Remove
                          </button>
                        </div>
                      );
                    })}
                    {registeredPasskeys.length === 0 && (
                      <p className="text-xs text-gray-500 bg-white border border-dashed rounded-xl p-4 text-center">
                        No biometric devices registered yet. Set up biometrics above to get started.
                      </p>
                    )}
                  </div>
                </>
              )}
            </div>
          </div>
        );

      case 'branding':
        if (!isAdmin) return null;
        return (
            <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
              <div className="bg-gray-50 p-4 border-b font-bold text-gray-700 flex items-center gap-2">
                <Briefcase size={18} /> Company Branding & Tax
              </div>
              <div className="p-6 space-y-4">
                <div className="flex items-center gap-6 pb-4 border-b">
                  {settings.companyLogo ? (
                    <MediaImage src={settings.companyLogo} alt="Logo" className="w-20 h-20 object-cover rounded-full border-2 p-1 shadow-sm" />
                  ) : (
                    <div className="w-20 h-20 bg-gray-100 rounded-full border-2 border-dashed flex items-center justify-center text-gray-400 text-xs">No Logo</div>
                  )}
                  <div>
                    <h3 className="text-sm font-bold text-gray-700 mb-1">Company Logo</h3>
                    <p className="text-xs text-gray-500 mb-2">Appears on login screen and receipts.</p>
                    <input type="file" accept="image/*" className="hidden" ref={fileInputRef} onChange={handleLogoUpload} />
                    <div className="flex gap-2">
                      <button type="button" onClick={() => fileInputRef.current?.click()} className="text-sm bg-gray-100 border hover:bg-gray-200 text-gray-700 px-3 py-1.5 rounded flex items-center gap-1 transition"><Upload size={14} /> Upload</button>
                      {settings.companyLogo && <button type="button" onClick={() => { updateSettings({ companyLogo: '' }); showSuccess('Logo removed!'); }} className="text-sm bg-red-50 text-red-600 hover:bg-red-100 px-3 py-1.5 rounded transition">Remove</button>}
                    </div>
                  </div>
                </div>
                <form onSubmit={handleBrandSave} className="space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className="block text-sm font-semibold text-gray-700 mb-1">Company Name</label><input type="text" value={brandForm.companyName} onChange={e => setBrandForm(f => ({ ...f, companyName: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" required /></div>
                    <div><label className="block text-sm font-semibold text-gray-700 mb-1">Currency (e.g. MWK, USD)</label><input type="text" value={brandForm.currency} onChange={e => setBrandForm(f => ({ ...f, currency: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" required /></div>
                  </div>
                  <div className="grid grid-cols-2 gap-3">
                    <div><label className="block text-sm font-semibold text-gray-700 mb-1">Phone</label><input type="text" value={brandForm.phone} onChange={e => setBrandForm(f => ({ ...f, phone: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" /></div>
                    <div><label className="block text-sm font-semibold text-gray-700 mb-1">TPIN</label><input type="text" value={brandForm.taxNumber} onChange={e => setBrandForm(f => ({ ...f, taxNumber: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" /></div>
                  </div>
                  <div><label className="block text-sm font-semibold text-gray-700 mb-1">Email</label><input type="email" value={brandForm.email} onChange={e => setBrandForm(f => ({ ...f, email: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" /></div>
                  <div>
                    <label className="block text-sm font-semibold text-gray-700 mb-1">
                      Business Physical Address &amp; Location
                    </label>
                    <textarea
                      rows={3}
                      value={brandForm.address}
                      onChange={e => setBrandForm(f => ({ ...f, address: e.target.value }))}
                      className="w-full p-3 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm resize-y min-h-[75px]"
                      placeholder="e.g. Plot 12, Victoria Avenue, Behind Total Filling Station, P.O. Box 123, Blantyre, Malawi"
                    />
                    <p className="text-[11px] text-gray-400 mt-0.5">
                      Printed on customer receipts, invoices, and shown on storefront contact chips.
                    </p>
                  </div>
                  <div className="pt-3 border-t">
                    <h4 className="font-bold text-sm text-gray-700 mb-3">Payment Details (MoMo & Bank)</h4>
                    <div className="grid grid-cols-2 gap-3 mb-3">
                      <div><label className="block text-xs font-semibold text-gray-700 mb-1">Airtel Money Number</label><input type="text" value={brandForm.airtelNumber} onChange={e => setBrandForm(f => ({ ...f, airtelNumber: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none font-mono" placeholder="e.g. 0999000000" /></div>
                      <div><label className="block text-xs font-semibold text-gray-700 mb-1">TNM Mpamba Number</label><input type="text" value={brandForm.mpambaNumber} onChange={e => setBrandForm(f => ({ ...f, mpambaNumber: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none font-mono" placeholder="e.g. 0888000000" /></div>
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-3 mb-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">NBS Bank Account Details</label>
                        <textarea
                          rows={2}
                          value={brandForm.nbsDetails}
                          onChange={e => setBrandForm(f => ({ ...f, nbsDetails: e.target.value }))}
                          className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none text-sm resize-y min-h-[60px]"
                          placeholder="e.g. NBS Bank - Acc: 1450001234567 - Blantyre Branch"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">National Bank (NBM) Details</label>
                        <textarea
                          rows={2}
                          value={brandForm.nbmDetails}
                          onChange={e => setBrandForm(f => ({ ...f, nbmDetails: e.target.value }))}
                          className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none text-sm resize-y min-h-[60px]"
                          placeholder="e.g. National Bank - Acc: 1005678901 - Custom Branch"
                        />
                      </div>
                    </div>
                  </div>
                  <div className="pt-3 border-t">
                    <h4 className="font-bold text-sm text-gray-700 mb-3">Tax Settings</h4>
                    <div className="grid grid-cols-3 gap-3">
                      <div><label className="block text-xs font-semibold text-gray-700 mb-1">Tax Name</label><input type="text" value={settings.taxName} onChange={e => updateSettings({ taxName: e.target.value }).catch(() => {})} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" /></div>
                      <div><label className="block text-xs font-semibold text-gray-700 mb-1">Rate (%)</label><input type="number" step="0.1" value={taxRateInput} onChange={e => setTaxRateInput(e.target.value)} onBlur={() => { const val = taxRateInput === '' ? 0 : (parseFloat(String(taxRateInput)) || 0); setTaxRateInput(val); updateSettings({ taxRate: val }).catch(() => {}); }} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" placeholder="0" /></div>
                      <div><label className="block text-xs font-semibold text-gray-700 mb-1">Type</label><select value={settings.taxType} onChange={e => updateSettings({ taxType: e.target.value as 'INCLUSIVE' | 'EXCLUSIVE' }).catch(() => {})} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none bg-white"><option value="EXCLUSIVE">Exclusive</option><option value="INCLUSIVE">Inclusive</option></select></div>
                    </div>
                  </div>
                  <button type="submit" className="w-full bg-primary text-white font-bold py-2.5 rounded-lg hover:bg-blue-700 transition active:scale-95">Save Settings</button>
                </form>
              </div>
            </div>
        );

      case 'storefront':
        if (!isAdmin || !hasFeature('storefrontEnabled')) return null;
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-blue-50 p-4 border-b font-bold text-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-800">
                <ShoppingBag size={20} className="text-emerald-600" />
                <span>WhatsApp Storefront &amp; Public Catalog</span>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={storefrontPath}
                  target="_blank"
                  rel="noreferrer"
                  className="text-xs bg-white hover:bg-emerald-50 text-emerald-700 font-bold px-3 py-1.5 rounded-lg border border-emerald-300 flex items-center gap-1.5 shadow-2xs transition"
                >
                  <ExternalLink size={13} />
                  <span>Preview Store</span>
                </a>
              </div>
            </div>

            <form onSubmit={handleStorefrontSave} className="p-6 space-y-5">
              {/* Shareable Store Link Banner */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-3">
                <div className="min-w-0">
                  <span className="text-[11px] font-bold text-slate-400 uppercase tracking-wider block mb-0.5">
                    Customer Storefront URL
                  </span>
                  <p className="font-mono text-xs font-semibold text-slate-700 truncate">
                    {window.location.origin}{storefrontPath}
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => {
                    navigator.clipboard.writeText(`${window.location.origin}${storefrontPath}`);
                    toast.success('Storefront link copied to clipboard!', {
                      description: 'Share this link with customers on WhatsApp, Facebook, or SMS.',
                    });
                  }}
                  className="px-3.5 py-1.5 bg-white hover:bg-slate-100 text-slate-800 text-xs font-bold rounded-lg border border-slate-300 shadow-2xs transition flex items-center gap-1.5 shrink-0 cursor-pointer"
                >
                  <Copy size={13} />
                  <span>Copy Store Link</span>
                </button>
              </div>

              {/* Status, WhatsApp & Delivery Fee */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Storefront Status
                  </label>
                  <select
                    value={storefrontForm.storefrontEnabled ? 'true' : 'false'}
                    onChange={(e) =>
                      setStorefrontForm((f) => ({ ...f, storefrontEnabled: e.target.value === 'true' }))
                    }
                    className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none bg-white font-semibold text-sm"
                  >
                    <option value="true">Active &amp; Accepting Orders</option>
                    <option value="false">Disabled (Under Maintenance)</option>
                  </select>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Toggle customer browsing &amp; WhatsApp checkout.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    WhatsApp Orders Phone Number
                  </label>
                  <input
                    type="text"
                    value={storefrontForm.storefrontWhatsApp}
                    onChange={(e) =>
                      setStorefrontForm((f) => ({ ...f, storefrontWhatsApp: e.target.value }))
                    }
                    className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none text-sm font-mono"
                    placeholder="e.g. +265 999 123 456"
                    required
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Include country code (+265).
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Standard Delivery Fee ({settings.currency || 'MWK'})
                  </label>
                  <input
                    type="number"
                    min="0"
                    step="50"
                    value={storefrontForm.storefrontDeliveryFee}
                    onChange={(e) =>
                      setStorefrontForm((f) => ({
                        ...f,
                        storefrontDeliveryFee: e.target.value === '' ? '' : (parseFloat(e.target.value) || 0),
                      }))
                    }
                    className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none text-sm font-semibold"
                    placeholder="e.g. 2500"
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Added when delivery is selected (0 = free).
                  </p>
                </div>
              </div>

              {/* Top Announcement / Promo Banner - Spacious Multi-line Window */}
              <div className="bg-slate-50/70 p-4 rounded-xl border border-slate-200/80 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-gray-800 flex items-center gap-1.5">
                    <span>Frontstore Welcome &amp; Top Promo Banner</span>
                  </label>
                  <span className="text-[11px] text-gray-400 font-mono">
                    {storefrontForm.storefrontBanner.length} chars
                  </span>
                </div>
                <textarea
                  rows={3}
                  value={storefrontForm.storefrontBanner}
                  onChange={(e) =>
                    setStorefrontForm((f) => ({ ...f, storefrontBanner: e.target.value }))
                  }
                  className="w-full p-3 bg-white border border-gray-300 rounded-xl focus:ring-2 focus:ring-primary focus:border-transparent outline-none text-sm leading-relaxed resize-y min-h-[85px]"
                  placeholder="e.g. Welcome to our Online Store! Order directly on WhatsApp for fast pickup or delivery."
                />
                <p className="text-[11px] text-gray-500">
                  Displayed as the welcome announcement at the very top of your storefront. Tap and drag the bottom-right corner to expand the window as needed.
                </p>
              </div>

              {/* Tagline / About - Spacious Multi-line Window */}
              <div className="bg-slate-50/70 p-4 rounded-xl border border-slate-200/80 space-y-1.5">
                <div className="flex items-center justify-between">
                  <label className="block text-xs font-bold text-gray-800 flex items-center gap-1.5">
                    <span>Store Tagline &amp; About Description</span>
                  </label>
                  <span className="text-[11px] text-gray-400 font-mono">
                    {storefrontForm.storefrontAbout.length} chars
                  </span>
                </div>
                <textarea
                  rows={4}
                  value={storefrontForm.storefrontAbout}
                  onChange={(e) =>
                    setStorefrontForm((f) => ({ ...f, storefrontAbout: e.target.value }))
                  }
                  className="w-full p-3 bg-white border border-gray-300 rounded-xl focus:ring-2 focus:ring-primary focus:border-transparent outline-none text-sm leading-relaxed resize-y min-h-[110px]"
                  placeholder="Your trusted supplier for quality stationery, phone repairs, printing and electronics. We guarantee genuine quality, transparent pricing, and rapid delivery across Malawi."
                />
                <p className="text-[11px] text-gray-500">
                  Shown beneath the main storefront heading. Ample space to describe your shop, catalog variety, branches, or customer assurances.
                </p>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-sm rounded-xl shadow-md shadow-emerald-600/20 transition flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 size={16} />
                  <span>Save Storefront Settings</span>
                </button>
              </div>
            </form>
          </div>
        );

      case 'notifications':
        if ((!isAdmin && user?.role !== 'MANAGER') || !hasFeature('pushNotificationsEnabled')) return null;
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-purple-50 p-4 border-b font-bold text-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-primary">
                <BellRing size={20} className="text-primary" />
                <span>Real-Time Push &amp; Sale Notifications</span>
              </div>
              <span className={`text-xs px-2.5 py-1 rounded-full font-bold flex items-center gap-1.5 ${
                pushPermission === 'granted'
                  ? 'bg-green-100 text-green-700'
                  : pushPermission === 'denied'
                  ? 'bg-red-100 text-red-700'
                  : 'bg-amber-100 text-amber-700'
              }`}>
                <span className={`w-2 h-2 rounded-full ${
                  pushPermission === 'granted' ? 'bg-green-500' : pushPermission === 'denied' ? 'bg-red-500' : 'bg-amber-500'
                }`} />
                {pushPermission === 'granted' ? 'Active' : pushPermission === 'denied' ? 'Blocked' : 'Not Enabled'}
              </span>
            </div>

            <div className="p-6 space-y-6">
              {/* Permission & Device Registration Banner */}
              <div className="p-4 bg-slate-50 border border-slate-200 rounded-xl flex flex-col sm:flex-row items-start sm:items-center justify-between gap-4">
                <div className="space-y-1">
                  <h4 className="font-bold text-sm text-gray-900">
                    {pushPermission === 'granted'
                      ? 'Push notifications are active on this device'
                      : pushPermission === 'denied'
                      ? 'Notifications are blocked in your browser settings'
                      : 'Enable notifications for this device'}
                  </h4>
                  <p className="text-xs text-gray-600 max-w-xl">
                    {pushPermission === 'granted'
                      ? 'You will receive instant alerts for new sales and orders even when the Staff Portal is closed, running in the background, or your phone is locked.'
                      : pushPermission === 'denied'
                      ? 'To receive alerts, click the lock/settings icon in your browser address bar and change Notifications to "Allow", then reload.'
                      : 'Tap the button below to grant permission and connect this device (phone, tablet, or desktop) to real-time sale alerts.'}
                  </p>
                </div>

                <div className="flex items-center gap-2 shrink-0 w-full sm:w-auto">
                  {pushPermission !== 'granted' ? (
                    <button
                      type="button"
                      onClick={handleEnablePush}
                      disabled={isRequestingPush || pushPermission === 'denied'}
                      className="w-full sm:w-auto px-4 py-2 bg-primary hover:bg-blue-700 text-white text-xs font-bold rounded-lg shadow-sm transition disabled:opacity-50 flex items-center justify-center gap-2 cursor-pointer"
                    >
                      {isRequestingPush ? <Loader2 size={14} className="animate-spin" /> : <BellRing size={14} />}
                      <span>Enable Notifications</span>
                    </button>
                  ) : (
                    <button
                      type="button"
                      onClick={handleSendTestPush}
                      disabled={isSendingTestPush}
                      className="w-full sm:w-auto px-3.5 py-2 bg-white hover:bg-gray-100 text-gray-700 border border-gray-300 text-xs font-bold rounded-lg shadow-2xs transition flex items-center justify-center gap-1.5 cursor-pointer"
                    >
                      {isSendingTestPush ? <Loader2 size={14} className="animate-spin" /> : <Sparkles size={14} className="text-amber-500" />}
                      <span>Send Test Alert</span>
                    </button>
                  )}
                </div>
              </div>

              {/* Notification Categories / Preferences */}
              <div className="space-y-3">
                <h4 className="text-xs font-bold text-gray-500 uppercase tracking-wider">
                  Notification Types &amp; Events
                </h4>

                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  {/* Cashier Sales */}
                  <div
                    onClick={() => handleTogglePref('notifyCashierSales')}
                    className="p-3.5 rounded-xl border border-gray-200 hover:border-primary/50 bg-white hover:bg-blue-50/20 cursor-pointer transition flex items-start justify-between gap-3"
                  >
                    <div>
                      <div className="font-bold text-sm text-gray-800 flex items-center gap-1.5">
                        <span>New Cashier Sales</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Instant push alert when a cashier records a POS sale.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifPrefs.notifyCashierSales}
                      onChange={() => {}}
                      className="mt-1 w-4 h-4 text-primary rounded accent-primary cursor-pointer"
                    />
                  </div>

                  {/* Online Orders */}
                  <div
                    onClick={() => handleTogglePref('notifyOnlineOrders')}
                    className="p-3.5 rounded-xl border border-gray-200 hover:border-primary/50 bg-white hover:bg-blue-50/20 cursor-pointer transition flex items-start justify-between gap-3"
                  >
                    <div>
                      <div className="font-bold text-sm text-gray-800 flex items-center gap-1.5">
                        <span>Online Store Orders</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Instant push alert when an order is placed on the online storefront.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifPrefs.notifyOnlineOrders}
                      onChange={() => {}}
                      className="mt-1 w-4 h-4 text-primary rounded accent-primary cursor-pointer"
                    />
                  </div>

                  {/* Credit Payments */}
                  <div
                    onClick={() => handleTogglePref('notifyCreditPayments')}
                    className="p-3.5 rounded-xl border border-gray-200 hover:border-primary/50 bg-white hover:bg-blue-50/20 cursor-pointer transition flex items-start justify-between gap-3"
                  >
                    <div>
                      <div className="font-bold text-sm text-gray-800 flex items-center gap-1.5">
                        <span>Payment &amp; Credit Alerts</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Alerts for customer credit transactions and debt repayments.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifPrefs.notifyCreditPayments}
                      onChange={() => {}}
                      className="mt-1 w-4 h-4 text-primary rounded accent-primary cursor-pointer"
                    />
                  </div>

                  {/* Low Stock */}
                  <div
                    onClick={() => handleTogglePref('notifyLowStock')}
                    className="p-3.5 rounded-xl border border-gray-200 hover:border-primary/50 bg-white hover:bg-blue-50/20 cursor-pointer transition flex items-start justify-between gap-3"
                  >
                    <div>
                      <div className="font-bold text-sm text-gray-800 flex items-center gap-1.5">
                        <span>Low-Stock Alerts</span>
                      </div>
                      <p className="text-xs text-gray-500 mt-0.5">
                        Alerts when product inventory reaches or drops below reorder level.
                      </p>
                    </div>
                    <input
                      type="checkbox"
                      checked={notifPrefs.notifyLowStock}
                      onChange={() => {}}
                      className="mt-1 w-4 h-4 text-primary rounded accent-primary cursor-pointer"
                    />
                  </div>
                </div>
              </div>
            </div>
          </div>
        );

      case 'savings':
        if (!isAdmin) return null;
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gradient-to-r from-emerald-50 via-teal-50 to-cyan-50 p-4 border-b font-bold text-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-emerald-800">
                <PiggyBank size={20} className="text-emerald-600" />
                <span>Daily Savings &amp; Reserve Fund Allocation</span>
              </div>
              <span className="text-[11px] font-bold px-2.5 py-0.5 rounded-full bg-emerald-100 text-emerald-800 border border-emerald-200 uppercase tracking-wider">
                Admin / Executive
              </span>
            </div>

            <form onSubmit={handleSavingsSave} className="p-6 space-y-5">
              <div className="flex items-center justify-between p-4 rounded-xl border bg-gray-50/50">
                <div className="space-y-0.5">
                  <div className="text-sm font-bold text-gray-800">Enable Daily Savings Target</div>
                  <div className="text-xs text-gray-500">
                    Calculates a target savings amount automatically from each day's realized net profit.
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input
                    type="checkbox"
                    checked={savingsForm.dailySavingsEnabled}
                    onChange={(e) => setSavingsForm(f => ({ ...f, dailySavingsEnabled: e.target.checked }))}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-emerald-600"></div>
                </label>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Daily Savings Percentage (%)
                  </label>
                  <div className="flex items-center gap-2">
                    <input
                      type="number"
                      min="0"
                      max="100"
                      step="any"
                      value={savingsForm.dailySavingsPercentage}
                      onChange={(e) => {
                        const val = e.target.value;
                        setSavingsForm(f => ({
                          ...f,
                          dailySavingsPercentage: val === '' ? '' : (parseFloat(val) || 0),
                        }));
                      }}
                      className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-bold"
                      placeholder="e.g. 10"
                      required
                    />
                    <span className="text-sm font-bold text-gray-500">%</span>
                  </div>
                  <p className="text-[11px] text-gray-400 mt-1">
                    Recommended: 10% - 20% of net realized profit.
                  </p>
                </div>

                <div>
                  <label className="block text-xs font-bold text-gray-700 mb-1">
                    Reserve Purpose / Account Name
                  </label>
                  <textarea
                    rows={2}
                    value={savingsForm.dailySavingsPurpose}
                    onChange={(e) =>
                      setSavingsForm(f => ({ ...f, dailySavingsPurpose: e.target.value }))
                    }
                    className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-emerald-500 outline-none text-sm resize-y min-h-[65px]"
                    placeholder="e.g. Business Reserve & Emergency Fund (Deposited to NBM Acc #...)"
                    required
                  />
                  <p className="text-[11px] text-gray-400 mt-1">
                    Displayed on Executive Dashboard and Daily Financial Reports.
                  </p>
                </div>
              </div>

              {/* Serving Reminder Timing */}
              <div className="flex items-center justify-between p-4 rounded-xl border bg-gray-50/50 gap-4">
                <div className="space-y-0.5 flex-1">
                  <div className="text-sm font-bold text-gray-800 flex items-center gap-1.5">
                    <BellRing size={15} className="text-emerald-600" /> Serving Reminder - Minutes Before Closing
                  </div>
                  <div className="text-xs text-gray-500">
                    How many minutes before closing time to send the daily serving/remittance notification to the cashier.
                  </div>
                </div>
                <div className="flex items-center gap-2 shrink-0">
                  <input
                    type="number"
                    min="1"
                    max="60"
                    step="1"
                    value={savingsForm.servingReminderMinutes}
                    onChange={(e) => {
                      const val = e.target.value;
                      setSavingsForm(f => ({
                        ...f,
                        servingReminderMinutes: val === '' ? '' : (parseInt(val, 10) || 0),
                      }));
                    }}
                    className="w-20 p-2.5 border rounded-lg focus:ring-2 focus:ring-emerald-500 outline-none text-sm font-bold text-center"
                    placeholder="10"
                  />
                  <span className="text-sm text-gray-500 font-medium">min</span>
                </div>
              </div>

              {/* Informational Safeguard Box */}
              <div className="bg-emerald-50/80 border border-emerald-200 rounded-xl p-3.5 text-xs text-emerald-950 space-y-1">
                <div className="font-bold flex items-center gap-1.5 text-emerald-800">
                  <ShieldCheck size={16} /> Realized Profit Safeguard:
                </div>
                <p className="text-emerald-900/90 leading-relaxed">
                  The savings target is calculated strictly from <strong>realized net profit</strong> (actual cash, mobile money, and bank collections minus operating expenses). Outstanding, uncollected credit sales are <strong>excluded</strong> until client debt is repaid. If the business has a net loss today, the calculated savings target is automatically <strong>{settings.currency || 'MWK'} 0</strong>.
                </p>
                <div className="text-[11px] text-emerald-800 font-semibold pt-0.5">
                  &bull; <strong>Role Privacy:</strong> Cashiers cannot see this configuration, profit margins, or target savings on their dashboard.
                </div>
              </div>

              <div className="pt-2 flex justify-end">
                <button
                  type="submit"
                  className="px-6 py-2.5 bg-emerald-600 hover:bg-emerald-700 active:scale-95 text-white font-bold text-sm rounded-xl shadow-md shadow-emerald-600/20 transition flex items-center gap-2 cursor-pointer"
                >
                  <CheckCircle2 size={16} />
                  <span>Save Savings Settings</span>
                </button>
              </div>
            </form>
          </div>
        );

      case 'stationery':
        if (!isAdmin) return null;
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gradient-to-r from-blue-50 via-indigo-50 to-sky-50 p-4 border-b font-bold text-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-blue-800">
                <Printer size={20} className="text-blue-600" />
                <span>Services &amp; Stationery Modules</span>
              </div>
              <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                settings.servicesEnabled !== false
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : 'bg-gray-100 text-gray-600 border-gray-200'
              }`}>
                {settings.servicesEnabled !== false ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            <div className="p-6 space-y-5">
              {/* Master Services Toggle */}
              <div className="flex items-center justify-between p-4 rounded-xl border bg-gray-50/50 gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-gray-800">Enable Services</div>
                  <div className="text-xs text-gray-500 max-w-xl leading-relaxed">
                    Turn this on if your business offers services (such as repairs, consultations, typing, printing, or labor). Turn it off if you only sell physical products to hide all service items, tabs, and buttons across POS, Inventory, Dashboard, and Storefront.
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={settings.servicesEnabled !== false}
                    onChange={async (e) => {
                      const enabled = e.target.checked;
                      await updateSettings({ servicesEnabled: enabled });
                      toast.success(
                        enabled
                          ? 'Services enabled across POS, Inventory, Dashboard & Storefront.'
                          : 'Services disabled — POS & Inventory streamlined for physical products only.'
                      );
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                </label>
              </div>

              {/* Stationery Services Sub-Toggle (only when Services & Plan feature are enabled) */}
              {hasFeature('stationeryEnabled') && settings.servicesEnabled !== false && (
                <div className="flex items-center justify-between p-4 rounded-xl border bg-gray-50/50 gap-4">
                  <div className="space-y-1">
                    <div className="text-sm font-bold text-gray-800">Enable Stationery &amp; Printing Services</div>
                    <div className="text-xs text-gray-500 max-w-xl leading-relaxed">
                      Turn this on for printing, photocopying, laminating, binding, or material-linked stationery services. Turn it off if you offer general services without stationery workflows.
                    </div>
                  </div>
                  <label className="relative inline-flex items-center cursor-pointer shrink-0">
                    <input
                      type="checkbox"
                      checked={settings.stationeryServicesEnabled !== false}
                      onChange={async (e) => {
                        const enabled = e.target.checked;
                        await updateSettings({ stationeryServicesEnabled: enabled });
                        toast.success(
                          enabled
                            ? 'Stationery Services enabled across Inventory, POS & Storefront.'
                            : 'Stationery Services disabled — system streamlined for general business use.'
                        );
                      }}
                      className="sr-only peer"
                    />
                    <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-blue-600"></div>
                  </label>
                </div>
              )}

              <div className="bg-blue-50/70 border border-blue-200 rounded-xl p-4 text-xs text-blue-950 space-y-1.5">
                <div className="font-bold text-blue-900">What changes when Services are disabled?</div>
                <ul className="list-disc pl-4 space-y-1 text-blue-900/90">
                  <li><strong>Point of Sale (POS):</strong> Hides all service items, the Services &amp; Stationery Services category filters, and service cards for a cleaner checkout screen.</li>
                  <li><strong>Inventory:</strong> Hides the Services and Stationery Services tabs, service categories, and the service item toggle when adding new stock.</li>
                  <li><strong>Dashboard &amp; Storefront:</strong> Hides Service Income, service quick actions, and excludes service items from the public online catalog.</li>
                </ul>
                <p className="text-[11px] text-blue-800 pt-1">
                  Existing configured services and past sales history remain safely preserved if you re-enable this later.
                </p>
              </div>
            </div>
          </div>
        );

      case 'wholesale':
        if (!isAdmin) return null;
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gradient-to-r from-indigo-50 via-blue-50 to-sky-50 p-4 border-b font-bold text-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-indigo-900">
                <Layers size={20} className="text-indigo-600" />
                <span>Wholesale &amp; Dual Pricing Mode</span>
              </div>
              <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                settings.wholesaleEnabled === true
                  ? 'bg-indigo-100 text-indigo-800 border-indigo-200'
                  : 'bg-gray-100 text-gray-600 border-gray-200'
              }`}>
                {settings.wholesaleEnabled === true ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex items-center justify-between p-4 rounded-xl border bg-gray-50/50 gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-gray-800">Enable Wholesale Selling</div>
                  <div className="text-xs text-gray-500 max-w-xl leading-relaxed">
                    Allow your business to sell products at both retail and wholesale prices (or wholesale-only / retail-only per product) with optional minimum wholesale quantities from a single shared stock balance.
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={settings.wholesaleEnabled === true}
                    onChange={async (e) => {
                      const enabled = e.target.checked;
                      try {
                        await updateSettings({
                          wholesaleEnabled: enabled,
                          wholesaleDisabledAt: enabled ? null : Date.now(),
                        });
                        addLog(
                          'WHOLESALE_SETTING_CHANGED',
                          `Wholesale selling ${enabled ? 'enabled' : 'disabled'} by ${user?.name || 'Admin'}`,
                        );
                        toast.success(
                          enabled
                            ? 'Wholesale selling enabled across POS, Inventory & Reports.'
                            : 'Wholesale selling disabled — POS is now Retail-only. Existing wholesale prices and sales history remain preserved.'
                        );
                      } catch (err: any) {
                        if (err?.message === 'OFFLINE_QUEUED') {
                          toast.warning('Offline', { description: 'Wholesale setting saved locally and will sync when online.' });
                        } else {
                          toast.error('Failed to update wholesale setting', { description: err?.message });
                        }
                      }
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-indigo-600"></div>
                </label>
              </div>

              <div className="bg-indigo-50/70 border border-indigo-200 rounded-xl p-4 text-xs text-indigo-950 space-y-1.5">
                <div className="font-bold text-indigo-900">How Wholesale Mode Works</div>
                <ul className="list-disc pl-4 space-y-1 text-indigo-900/90">
                  <li><strong>Flexible per-product pricing:</strong> Configure each physical product as <em>Retail Only</em>, <em>Wholesale Only</em>, or <em>Both</em>, with an optional minimum wholesale purchase quantity.</li>
                  <li><strong>Single shared inventory:</strong> Both Retail and Wholesale sales deduct from the exact same stock count—no duplicate products needed.</li>
                  <li><strong>Services stay Retail-only:</strong> Service and Stationery Service items remain strictly available in Retail POS mode.</li>
                  <li><strong>Safe to toggle anytime:</strong> Disabling Wholesale hides the Wholesale POS option while safely preserving all configured wholesale prices and historical wholesale transactions.</li>
                </ul>
              </div>
            </div>
          </div>
        );

      case 'mraTax':
        if (!isAdmin) return null;
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gradient-to-r from-amber-50 via-orange-50 to-yellow-50 p-4 border-b font-bold text-gray-800 flex items-center justify-between">
              <div className="flex items-center gap-2 text-amber-900">
                <Landmark size={20} className="text-amber-600" />
                <span>MRA Tax Payment Tracking (Annual &amp; Monthly)</span>
              </div>
              <span className={`text-xs font-bold px-2.5 py-0.5 rounded-full border ${
                settings.mraTaxEnabled === true
                  ? 'bg-emerald-100 text-emerald-800 border-emerald-200'
                  : 'bg-gray-100 text-gray-600 border-gray-200'
              }`}>
                {settings.mraTaxEnabled === true ? 'Enabled' : 'Disabled'}
              </span>
            </div>

            <div className="p-6 space-y-5">
              <div className="flex items-center justify-between p-4 rounded-xl border bg-gray-50/50 gap-4">
                <div className="space-y-1">
                  <div className="text-sm font-bold text-gray-800">Enable MRA Tax Payment Tracker</div>
                  <div className="text-xs text-gray-500 max-w-xl leading-relaxed">
                    Turn this on if your business files VAT, PAYE, Turnover Tax, Provisional Tax, or Withholding Tax with the Malawi Revenue Authority (MRA). Tracks monthly payment history and builds an annual MRA compliance statement.
                  </div>
                </div>
                <label className="relative inline-flex items-center cursor-pointer shrink-0">
                  <input
                    type="checkbox"
                    checked={settings.mraTaxEnabled === true}
                    onChange={async (e) => {
                      const enabled = e.target.checked;
                      await updateSettings({ mraTaxEnabled: enabled });
                      toast.success(
                        enabled
                          ? 'MRA Tax Tracker enabled — now visible in the Admin sidebar.'
                          : 'MRA Tax Tracker disabled and hidden from navigation.'
                      );
                    }}
                    className="sr-only peer"
                  />
                  <div className="w-11 h-6 bg-gray-200 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-5 after:w-5 after:transition-all peer-checked:bg-amber-600"></div>
                </label>
              </div>

              <div className="flex flex-col sm:flex-row sm:items-center justify-between gap-3 p-4 rounded-xl border bg-white">
                <div>
                  <div className="text-xs font-bold uppercase tracking-wide text-gray-500">Registered TPIN</div>
                  <div className="text-sm font-mono font-bold text-gray-900 mt-0.5">
                    {settings.taxNumber || 'Not configured yet'}
                  </div>
                </div>
                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setActiveSection('branding')}
                    className="px-3 py-1.5 text-xs font-semibold border rounded-lg hover:bg-gray-50 cursor-pointer"
                  >
                    {settings.taxNumber ? 'Edit TPIN' : 'Add TPIN'}
                  </button>
                  {settings.mraTaxEnabled === true && (
                    <button
                      type="button"
                      onClick={() => navigate('/mra-tax')}
                      className="px-3 py-1.5 text-xs font-bold bg-amber-600 text-white rounded-lg hover:bg-amber-700 cursor-pointer"
                    >
                      Open MRA Tracker
                    </button>
                  )}
                </div>
              </div>

              <div className="bg-amber-50/70 border border-amber-200 rounded-xl p-4 text-xs text-amber-950 space-y-1.5">
                <div className="font-bold text-amber-900">What happens when disabled?</div>
                <ul className="list-disc pl-4 space-y-1 text-amber-900/90">
                  <li><strong>Navigation:</strong> Hides <em>MRA Tax Tracker</em> from the sidebar so businesses without MRA tax obligations see a cleaner menu.</li>
                  <li><strong>Data Safety:</strong> Any previously logged MRA payments and PRN receipts remain safely preserved if you re-enable tracking later.</li>
                </ul>
              </div>
            </div>
          </div>
        );

      case 'users':
        if (!isAdmin) return null;
        return (
          <div className="space-y-6">
            {passwordRequests && passwordRequests.filter(r => r.status === 'PENDING').length > 0 && (
          <div className="bg-white rounded-xl shadow-sm border border-amber-200 overflow-hidden">
            <div className="bg-amber-50 p-4 border-b border-amber-200 flex justify-between items-center">
              <div className="font-bold text-amber-800 flex items-center gap-2">
                <ShieldCheck size={18} className="text-amber-600" /> Pending Password Change Requests
              </div>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left">
                <thead>
                  <tr className="border-b text-sm bg-gray-50">
                    <th className="p-4 font-semibold text-gray-600">User Name</th>
                    <th className="p-4 font-semibold text-gray-600">Reason</th>
                    <th className="p-4 font-semibold text-gray-600">Requested</th>
                    <th className="p-4 font-semibold text-gray-600 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {passwordRequests.filter(r => r.status === 'PENDING').map(req => (
                    <tr key={req.id} className="hover:bg-amber-50/50 transition">
                      <td className="p-4 font-medium">{req.userName}</td>
                      <td className="p-4 text-gray-600 text-sm">
                        <span className="bg-gray-100 text-gray-700 px-2 py-1 rounded text-xs font-medium border">
                          {req.reason}
                        </span>
                      </td>
                      <td className="p-4 text-gray-500 text-sm">
                        {new Date(req.requestedAt).toLocaleString()}
                      </td>
                      <td className="p-4 text-right">
                        <div className="flex gap-2 justify-end">
                          <button
                            onClick={async () => {
                              try {
                                await approvePasswordRequest(req.id);
                                toast.success(`Approved password change for ${req.userName}`);
                              } catch(e) {
                                toast.error('Failed to approve request');
                              }
                            }}
                            className="flex items-center gap-1 text-xs bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 px-3 py-1.5 rounded font-bold transition"
                          >
                            <CheckCircle2 size={14} /> Approve
                          </button>
                          <button
                            onClick={async () => {
                              try {
                                await rejectPasswordRequest(req.id);
                                toast.success(`Rejected password change for ${req.userName}`);
                              } catch(e) {
                                toast.error('Failed to reject request');
                              }
                            }}
                            className="flex items-center gap-1 text-xs bg-red-50 text-red-700 hover:bg-red-100 border border-red-200 px-3 py-1.5 rounded font-bold transition"
                          >
                            <Trash2 size={14} /> Reject
                          </button>
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </div>
            )}
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gray-50 p-4 border-b flex justify-between items-center">
              <div className="font-bold text-gray-700 flex items-center gap-2"><Users size={18} /> User Management</div>
              <button onClick={() => setShowAddUser(true)} className="flex items-center gap-1.5 bg-primary text-white text-sm px-3 py-1.5 rounded-lg hover:bg-blue-700 transition font-medium">
                <Plus size={16} /> Add User
              </button>
            </div>
            <div className="overflow-x-auto">
              <table className="w-full text-left text-sm">
                <thead>
                  <tr className="border-b bg-gray-50/50">
                    <th className="p-4 font-semibold text-gray-600">Name</th>
                    <th className="p-4 font-semibold text-gray-600">Email</th>
                    <th className="p-4 font-semibold text-gray-600">Role</th>
                    <th className="p-4 font-semibold text-gray-600">Branch</th>
                    <th className="p-4 font-semibold text-gray-600">Status</th>
                    <th className="p-4 font-semibold text-gray-600 text-right">Actions</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {users.map(u => {
                    const isOnline = Date.now() - (u.lastActiveAt || 0) < 3 * 60 * 1000;
                    const branchLabel = branches.find(b => b.id === u.branchId)?.name || (u.branchId === 'main' ? 'Main Branch' : u.branchId || '—');
                    const warnCount = (u.warnings || []).length;
                    return (
                      <tr key={u.id} className="hover:bg-gray-50/70 transition">
                        {/* Name */}
                        <td className="p-4 font-medium">
                          <div className="flex items-center gap-2 flex-wrap">
                            {u.name}
                            {u.id === user?.id && <span className="text-xs bg-blue-100 text-blue-700 px-1.5 py-0.5 rounded-full font-semibold">You</span>}
                            {warnCount > 0 && (
                              <span title={`${warnCount} warning(s)`} className="text-xs bg-amber-100 text-amber-700 border border-amber-200 px-1.5 py-0.5 rounded-full font-bold flex items-center gap-0.5">
                                <AlertTriangle size={10} /> {warnCount}
                              </span>
                            )}
                          </div>
                        </td>
                        {/* Email */}
                        <td className="p-4 text-gray-500">
                          {u.id === user?.id
                            ? (user?.email || '—')
                            : (u.email?.includes('@') ? u.email : '—')}
                        </td>
                        {/* Role */}
                        <td className="p-4">
                          <span className={`text-xs font-bold px-2 py-1 rounded-full ${
                            u.role === 'ADMIN' ? 'bg-purple-100 text-purple-700' :
                            u.role === 'MANAGER' ? 'bg-indigo-100 text-indigo-700' :
                            'bg-blue-100 text-blue-700'
                          }`}>
                            {u.role}
                          </span>
                        </td>
                        {/* Branch */}
                        <td className="p-4 text-gray-500">{branchLabel}</td>
                        {/* Status */}
                        <td className="p-4">
                          {u.isSuspended ? (
                            <span className="flex items-center gap-1 text-xs font-semibold text-red-700 bg-red-50 border border-red-200 px-2 py-1 rounded-full w-max">
                              <Ban size={10} /> Suspended
                            </span>
                          ) : !u.isActive ? (
                            <span className="flex items-center gap-1 text-xs font-semibold text-gray-500 bg-gray-100 border border-gray-200 px-2 py-1 rounded-full w-max">
                              <UserX size={10} /> Inactive
                            </span>
                          ) : isOnline ? (
                            <span className="flex items-center gap-1.5 text-xs font-semibold text-green-700 bg-green-50 border border-green-100 px-2 py-1 rounded-full w-max">
                              <span className="w-1.5 h-1.5 rounded-full bg-green-500 animate-pulse" /> Online
                            </span>
                          ) : (
                            <span className="flex items-center gap-1.5 text-xs font-semibold text-gray-500 bg-gray-50 border border-gray-200 px-2 py-1 rounded-full w-max">
                              <span className="w-1.5 h-1.5 rounded-full bg-gray-400" /> Active
                            </span>
                          )}
                        </td>
                        {/* Actions */}
                        <td className="p-4">
                          <div className="flex gap-1.5 justify-end flex-wrap">
                            {/* Edit */}
                            <button
                              onClick={() => openEditUser(u)}
                              title="Edit user"
                              className="flex items-center gap-1 text-xs bg-blue-50 text-blue-700 hover:bg-blue-100 border border-blue-200 px-2.5 py-1.5 rounded font-medium transition"
                            >
                              <Edit2 size={13} /> Edit
                            </button>
                            {/* Suspend / Activate / Deactivate */}
                            {u.id !== user?.id && (
                              u.isSuspended ? (
                                <button
                                  onClick={() => handleActivate(u)}
                                  title="Unsuspend and activate"
                                  className="flex items-center gap-1 text-xs bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 px-2.5 py-1.5 rounded font-medium transition"
                                >
                                  <UserCheck size={13} /> Activate
                                </button>
                              ) : u.isActive ? (
                                <>
                                  <button
                                    onClick={() => handleSuspend(u)}
                                    title="Suspend account"
                                    className="flex items-center gap-1 text-xs bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 px-2.5 py-1.5 rounded font-medium transition"
                                  >
                                    <Ban size={13} /> Suspend
                                  </button>
                                  <button
                                    onClick={() => handleDeactivate(u)}
                                    title="Deactivate account"
                                    className="flex items-center gap-1 text-xs bg-gray-50 text-gray-600 hover:bg-gray-100 border border-gray-200 px-2.5 py-1.5 rounded font-medium transition"
                                  >
                                    <UserX size={13} />
                                  </button>
                                </>
                              ) : (
                                <button
                                  onClick={() => handleActivate(u)}
                                  title="Activate account"
                                  className="flex items-center gap-1 text-xs bg-green-50 text-green-700 hover:bg-green-100 border border-green-200 px-2.5 py-1.5 rounded font-medium transition"
                                >
                                  <UserCheck size={13} /> Activate
                                </button>
                              )
                            )}
                            {/* Warn */}
                            <button
                              onClick={() => openWarnUser(u)}
                              title="Issue warning"
                              className="flex items-center gap-1 text-xs bg-amber-50 text-amber-700 hover:bg-amber-100 border border-amber-200 px-2.5 py-1.5 rounded font-medium transition"
                            >
                              <BellRing size={13} /> Warn
                            </button>
                            {/* Reset Password */}
                            <button
                              onClick={() => { setResetTarget(u.id); setNewPassword(''); setShowNewPw(false); }}
                              title="Reset password"
                              className="flex items-center gap-1 text-xs bg-orange-50 text-orange-700 hover:bg-orange-100 border border-orange-200 px-2.5 py-1.5 rounded font-medium transition"
                            >
                              <KeyRound size={13} />
                            </button>
                            {/* Delete */}
                            {u.id !== user?.id && (
                              <button
                                onClick={() => handleDeleteUser(u.id, u.name)}
                                title="Delete user"
                                className="flex items-center gap-1 text-xs bg-red-50 text-red-600 hover:bg-red-100 border border-red-200 px-2.5 py-1.5 rounded font-medium transition"
                              >
                                <Trash2 size={13} />
                              </button>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
          </div>
        );

      case 'security':
        if (!isAdmin) return null;
        return (
        <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
          <div className="bg-gray-50 p-4 border-b font-bold text-gray-700 flex items-center gap-2">
            <Lock size={18} /> System Security & Auto-Lock Settings
          </div>
          {isAdmin && <form onSubmit={handleSecuritySave} className="p-6">
            <div className="flex items-center justify-between p-4 bg-blue-50 border border-blue-100 rounded-lg mb-6">
              <div>
                <h3 className="font-bold text-gray-800 flex items-center gap-2">Automatic System Lock</h3>
                <p className="text-sm text-gray-600 mt-1">Lock the system outside of business hours. Admins can temporarily unlock it.</p>
              </div>
              <label className="relative inline-flex items-center cursor-pointer">
                <input
                  type="checkbox"
                  className="sr-only"
                  checked={securityForm.autoLockEnabled}
                  onChange={e => setSecurityForm(f => ({ ...f, autoLockEnabled: e.target.checked }))}
                />
                <div
                  style={{
                    width: 44, height: 24, borderRadius: 12, position: 'relative',
                    backgroundColor: securityForm.autoLockEnabled ? 'var(--color-primary, #2563eb)' : '#d1d5db',
                    transition: 'background-color 0.2s',
                    flexShrink: 0,
                  }}
                >
                  <div style={{
                    position: 'absolute', top: 2, left: securityForm.autoLockEnabled ? 22 : 2,
                    width: 20, height: 20, borderRadius: 10, backgroundColor: 'white',
                    transition: 'left 0.2s', boxShadow: '0 1px 3px rgba(0,0,0,0.3)'
                  }} />
                </div>
              </label>
            </div>
            
            {securityForm.autoLockEnabled && (
              <div className="grid grid-cols-1 md:grid-cols-3 gap-6 mb-6">
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Work Start Time</label>
                  <input type="time" value={securityForm.workTimeStart} onChange={e => setSecurityForm(f => ({ ...f, workTimeStart: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Work End Time</label>
                  <input type="time" value={securityForm.workTimeEnd} onChange={e => setSecurityForm(f => ({ ...f, workTimeEnd: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" />
                </div>
                <div>
                  <label className="block text-sm font-semibold text-gray-700 mb-1">Admin Idle Lock (mins)</label>
                  <input
                    type="number"
                    min="1"
                    max="60"
                    value={securityForm.idleLockMinutes}
                    onChange={e => {
                      const val = e.target.value;
                      setSecurityForm(f => ({
                        ...f,
                        idleLockMinutes: val === '' ? '' : (parseInt(val, 10) || 0),
                      }));
                    }}
                    className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none"
                    placeholder="10"
                  />
                </div>
              </div>
            )}
            
            
            <button type="submit" className="w-full md:w-auto bg-primary text-white font-bold px-6 py-2.5 rounded-lg hover:bg-blue-700 transition active:scale-95">Save Security Settings</button>
          </form>}
        </div>
        );

      case 'data':
        if (!isAdmin) return null;
        return (
          <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
            <div className="bg-gray-50 p-4 border-b font-bold text-gray-700 flex items-center gap-2">
              <RefreshCw size={18} /> System Data & Backup
            </div>
            <div className="p-6">
              <div className="bg-blue-50 border border-blue-100 rounded-xl p-4 mb-6">
                <p className="text-sm text-blue-800 font-medium">
                  This system automatically syncs with the secure cloud for maximum reliability, while keeping offline copies for blazing fast performance. However, downloading manual backups is still highly recommended for your own business records.
                </p>
              </div>

              <div className="grid grid-cols-1 md:grid-cols-4 gap-4">
                <div className="border rounded-xl p-4 flex flex-col items-center justify-center text-center">
                  <div className="w-12 h-12 bg-blue-100 rounded-full flex items-center justify-center mb-3">
                    <Download className="text-blue-600" size={24} />
                  </div>
                  <h4 className="font-bold text-gray-700 mb-1">Export Backup</h4>
                  <p className="text-xs text-gray-500 mb-4">Download a full JSON backup of all sales, inventory, and settings.</p>
                  <button
                    onClick={handleExportData}
                    disabled={isExportingBackup}
                    className="w-full py-2 bg-blue-600 text-white rounded-lg text-sm font-bold hover:bg-blue-700 transition mt-auto active:scale-95 disabled:opacity-60 flex items-center justify-center gap-1.5"
                  >
                    {isExportingBackup ? <Loader2 size={15} className="animate-spin" /> : null}
                    <span>{isExportingBackup ? 'Exporting...' : 'Download JSON'}</span>
                  </button>
                </div>

                <div className="border rounded-xl p-4 flex flex-col items-center justify-center text-center">
                  <div className="w-12 h-12 bg-green-100 rounded-full flex items-center justify-center mb-3">
                    <Upload className="text-green-600" size={24} />
                  </div>
                  <h4 className="font-bold text-gray-700 mb-1">Import Backup</h4>
                  <p className="text-xs text-gray-500 mb-4">Upload a previously saved JSON backup to restore your data.</p>
                  <label className="w-full py-2 bg-green-600 text-white rounded-lg text-sm font-bold hover:bg-green-700 transition cursor-pointer text-center mt-auto block">
                    Upload Backup (.json)
                    <input type="file" accept=".json,application/json" className="hidden" onChange={handleImportData} />
                  </label>
                </div>

                <div className="border rounded-xl p-4 flex flex-col items-center justify-center text-center bg-purple-50/30">
                  <div className="w-12 h-12 bg-purple-100 rounded-full flex items-center justify-center mb-3">
                    <Sparkles className="text-purple-600" size={24} />
                  </div>
                  <h4 className="font-bold text-gray-700 mb-1">Clear AI Cache</h4>
                  <p className="text-xs text-gray-500 mb-4">Clear pre-computed AI image embeddings. Forces a full recompute on next page load.</p>
                  <button onClick={async () => { await clearEmbeddingCache(); toast.success('AI Image Cache cleared!'); }} className="w-full py-2 bg-purple-600 text-white rounded-lg text-sm font-bold hover:bg-purple-700 transition mt-auto">Clear AI Cache</button>
                </div>

                <div className="border border-red-100 rounded-xl p-4 flex flex-col items-center justify-center text-center bg-red-50/30">
                  <div className="w-12 h-12 bg-red-100 rounded-full flex items-center justify-center mb-3">
                    <AlertTriangle className="text-red-600" size={24} />
                  </div>
                  <h4 className="font-bold text-red-700 mb-1">Data Reset</h4>
                  <p className="text-xs text-gray-500 mb-4">Selectively wipe Sales, Expenses, Inventory, or Audit Logs. Irreversible.</p>
                  <button onClick={handleFactoryReset} className="w-full py-2 bg-red-600 text-white rounded-lg text-sm font-bold hover:bg-red-700 transition mt-auto active:scale-95">Reset Data...</button>
                </div>
              </div>
              <div className="mt-6 rounded-xl border border-amber-200 bg-amber-50/50 p-4">
                <div className="flex items-start gap-3">
                  <div className="rounded-full bg-amber-100 p-2 text-amber-700"><Database size={19} /></div>
                  <div className="min-w-0 flex-1">
                    <h4 className="font-bold text-gray-800">Bulk Historical Sales Cleanup</h4>
                    <p className="mt-1 text-xs leading-relaxed text-gray-600">
                      Permanently remove cloud sales dated before a selected date to reduce Firestore storage. This does not delete products, stock quantities, inventory movement history, expenses, staff, or settings. Unpaid and partially paid credit sales are automatically protected.
                    </p>
                    <div className="mt-4 grid grid-cols-1 gap-3 sm:grid-cols-[minmax(0,1fr)_auto] sm:items-end">
                      <div>
                        <label className="mb-1 block text-xs font-semibold text-gray-700">Delete sales dated before</label>
                        <input
                          type="date"
                          value={salesCleanupBeforeDate}
                          onChange={e => { setSalesCleanupBeforeDate(e.target.value); setSalesCleanupPreview(null); }}
                          className="w-full rounded-lg border bg-white px-3 py-2 text-sm"
                        />
                      </div>
                      <button
                        type="button"
                        onClick={handlePreviewSalesCleanup}
                        disabled={salesCleanupBusy || !salesCleanupBeforeDate}
                        className="rounded-lg border border-amber-300 bg-white px-4 py-2 text-sm font-bold text-amber-800 hover:bg-amber-100 disabled:opacity-50"
                      >
                        {salesCleanupBusy ? 'Please wait...' : 'Preview records'}
                      </button>
                    </div>
                    {salesCleanupPreview && (
                      <div className="mt-4 rounded-lg border border-gray-200 bg-white p-3 text-sm">
                        <div className="flex justify-between gap-3"><span className="text-gray-600">Sales eligible for deletion</span><strong>{salesCleanupPreview.eligibleCount.toLocaleString()}</strong></div>
                        <div className="mt-2 flex justify-between gap-3"><span className="text-gray-600">Outstanding credit sales protected</span><strong>{salesCleanupPreview.protectedCreditCount.toLocaleString()}</strong></div>
                        <div className="mt-2 flex justify-between gap-3"><span className="text-gray-600">Sales with unreadable dates skipped</span><strong>{salesCleanupPreview.undatedCount.toLocaleString()}</strong></div>
                        {salesCleanupPreview.scanLimitReached && <p className="mt-2 rounded-md bg-blue-50 p-2 text-xs text-blue-800">The preview reached its 10,000-record safety limit. After this batch, run Preview records again to check whether more old sales remain.</p>}
                        <p className="mt-3 rounded-md bg-amber-50 p-2 text-xs leading-relaxed text-amber-900">
                          Deletion is permanent. Sales history and transaction-level reports for the deleted period will no longer be available in MsikaFlo. Export and keep your backup outside Firestore first. This cleanup does not recalculate stock or delete inventory movement records.
                        </p>
                        <button
                          type="button"
                          onClick={handleDownloadCleanupBackup}
                          disabled={isExportingBackup || salesCleanupBusy}
                          className="mt-3 w-full rounded-lg border border-blue-200 bg-blue-50 px-3 py-2 text-xs font-bold text-blue-800 hover:bg-blue-100 disabled:opacity-50"
                        >
                          {isExportingBackup ? 'Preparing full cloud backup...' : 'Download full cloud backup'}
                        </button>
                        <label className="mt-3 flex items-start gap-2 text-xs text-gray-700">
                          <input type="checkbox" checked={salesCleanupBackupConfirmed} onChange={e => setSalesCleanupBackupConfirmed(e.target.checked)} className="mt-0.5" />
                          <span>I have saved the downloaded full business backup somewhere safe outside Firestore.</span>
                        </label>
                        <label className="mt-3 block text-xs font-semibold text-gray-700">
                          Type DELETE to confirm
                          <input
                            type="text"
                            value={salesCleanupConfirmText}
                            onChange={e => setSalesCleanupConfirmText(e.target.value)}
                            autoComplete="off"
                            className="mt-1 w-full rounded-lg border px-3 py-2 text-sm font-normal"
                            placeholder="DELETE"
                          />
                        </label>
                        <button
                          type="button"
                          onClick={handleBulkSalesCleanup}
                          disabled={salesCleanupBusy || salesCleanupPreview.eligibleCount <= 0 || !salesCleanupBackupConfirmed || salesCleanupConfirmText.trim().toUpperCase() !== 'DELETE'}
                          className="mt-3 w-full rounded-lg bg-red-600 px-4 py-2.5 text-sm font-bold text-white hover:bg-red-700 disabled:cursor-not-allowed disabled:opacity-50"
                        >
                          {salesCleanupBusy ? 'Cleaning up...' : `Permanently delete ${salesCleanupPreview.eligibleCount.toLocaleString()} old sales`}
                        </button>
                      </div>
                    )}
                  </div>
                </div>
              </div>
            </div>
          </div>
        );

      case 'audit':
        if (!isAdmin) return null;
        return <AuditLogs />;

      default:
        return null;
    }
  };

  return (
    <div className="p-2 sm:p-4 md:p-6 w-full pb-24">
      {activeSection === null ? (
        // â”€â”€ Landing Page: Categories List (NOT cards) â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
        <div>
          <div className="mb-4 sm:mb-6">
            <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-primary flex items-center gap-2">
              <SettingsIcon size={26} className="sm:w-8 sm:h-8" /> Settings
            </h1>
            <p className="text-gray-500 text-xs sm:text-sm mt-0.5 sm:mt-1">
              Manage your profile, system preferences, users, and business configurations.
            </p>
          </div>

          <div className="space-y-5 sm:space-y-6">
            {IS_SAAS_ENABLED && isAdmin && tenantCtx && (
              <div className="bg-white rounded-xl shadow-sm border overflow-hidden">
                <div className="bg-gray-50/80 px-4 py-3 border-b text-xs font-bold uppercase tracking-wider text-gray-500">
                  SaaS Subscription &amp; Plan
                </div>
                <button
                  type="button"
                  onClick={() => navigate('/billing')}
                  className="w-full flex items-center gap-3 sm:gap-4 px-4 py-3.5 hover:bg-gray-50/80 active:bg-gray-100 transition text-left group cursor-pointer"
                >
                  <div className="w-10 h-10 rounded-xl flex items-center justify-center shrink-0 bg-emerald-50 text-emerald-600 border border-emerald-100">
                    <CreditCard size={20} />
                  </div>
                  <div className="flex-1 min-w-0">
                    <div className="font-bold text-gray-800 text-sm sm:text-base group-hover:text-primary transition flex items-center gap-2">
                      <span>Billing, Plan &amp; Subscription</span>
                    </div>
                    <p className="text-xs text-gray-500 mt-0.5 leading-normal">
                      {subBanner.isLifetime && !subBanner.isBlocked
                        ? 'Lifetime Licence • Status: ACTIVE • No renewal required'
                        : tenantCtx.subscriptionStatus === 'trial'
                          ? (
                            <>
                              FREE TRIAL ({tenantCtx.packageId.toUpperCase()})
                              {subBanner.daysRemaining > 0 && subBanner.daysRemaining < 900 ? ` • ${subBanner.daysRemaining}d left` : ''}
                              {' '}— Upgrade to Monthly, Annual, or Lifetime without losing data
                            </>
                          )
                          : (
                            <>
                              {tenantCtx.packageId.toUpperCase()} Plan &bull; Status: {tenantCtx.subscriptionStatus.toUpperCase()}
                              {subBanner.daysRemaining > 0 && subBanner.daysRemaining < 900 ? ` (${subBanner.daysRemaining}d remaining)` : ''}
                            </>
                          )}
                    </p>
                  </div>
                  <span className="text-[11px] px-2.5 py-0.5 rounded-full font-bold shrink-0 hidden sm:inline-block bg-emerald-50 text-emerald-700 border border-emerald-200 capitalize">
                    {subBanner.isLifetime && !subBanner.isBlocked ? 'Lifetime' : tenantCtx.packageId}
                  </span>
                  <ChevronRight size={18} className="text-gray-400 shrink-0 group-hover:text-primary group-hover:translate-x-0.5 transition" />
                </button>
              </div>
            )}
            {categoryGroups.map((group) => {
              const visibleItems = group.items.filter((item) => item.visible);
              if (visibleItems.length === 0) return null;

              return (
                <div key={group.groupTitle} className="bg-white rounded-xl shadow-sm border overflow-hidden">
                  <div className="bg-gray-50/80 px-4 py-3 border-b text-xs font-bold uppercase tracking-wider text-gray-500">
                    {group.groupTitle}
                  </div>
                  <div className="divide-y divide-gray-100">
                    {visibleItems.map((item) => (
                      <button
                        key={item.id}
                        type="button"
                        onClick={() => handleSelectSection(item.id)}
                        className="w-full flex items-center gap-3 sm:gap-4 px-4 py-3.5 hover:bg-gray-50/80 active:bg-gray-100 transition text-left group cursor-pointer"
                      >
                        <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${item.iconBg}`}>
                          {item.icon}
                        </div>
                        <div className="flex-1 min-w-0">
                          <div className="font-bold text-gray-800 text-sm sm:text-base group-hover:text-primary transition flex items-center gap-2">
                            <span>{item.title}</span>
                          </div>
                          <p className="text-xs text-gray-500 mt-0.5 leading-normal">
                            {item.description}
                          </p>
                        </div>
                        {item.badge && (
                          <span className={`text-[11px] px-2.5 py-0.5 rounded-full font-bold shrink-0 hidden sm:inline-block ${item.badgeColor || 'bg-gray-100 text-gray-700'}`}>
                            {item.badge}
                          </span>
                        )}
                        <ChevronRight size={18} className="text-gray-400 shrink-0 group-hover:text-primary group-hover:translate-x-0.5 transition" />
                      </button>
                    ))}
                  </div>
                </div>
              );
            })}
          </div>
        </div>
      ) : (
        // â”€â”€ Active Section Detail View with Back Header â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€â”€
        <div>
          <div className="mb-4 sm:mb-6">
            <button
              type="button"
              onClick={() => handleSelectSection(null)}
              className="inline-flex items-center gap-2 text-sm font-semibold text-gray-600 hover:text-primary transition active:scale-95 py-1.5 px-2.5 -ml-2 rounded-lg hover:bg-gray-100 cursor-pointer mb-2"
            >
              <ArrowLeft size={18} />
              <span>Back to Settings</span>
            </button>
            <div className="flex items-center justify-between gap-3">
              <div className="flex items-center gap-3">
                <div className={`w-10 h-10 rounded-xl flex items-center justify-center shrink-0 ${currentCategory?.iconBg || 'bg-blue-50 text-blue-600'}`}>
                  {currentCategory?.icon || <SettingsIcon size={20} />}
                </div>
                <div>
                  <h1 className="text-xl sm:text-2xl font-bold text-gray-800">
                    {currentCategory?.title || 'Section Settings'}
                  </h1>
                  <p className="text-xs sm:text-sm text-gray-500 mt-0.5">
                    {currentCategory?.description}
                  </p>
                </div>
              </div>
              {currentCategory?.badge && (
                <span className={`text-xs px-3 py-1 rounded-full font-bold shrink-0 hidden sm:inline-block ${currentCategory.badgeColor || 'bg-gray-100 text-gray-700'}`}>
                  {currentCategory.badge}
                </span>
              )}
            </div>
          </div>

          <div className="space-y-6">
            {renderSectionContent()}
          </div>
        </div>
      )}

      {/* Global Modals */}
      {/* Reset Password Modal */}
      {resetTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setResetTarget(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-5">
              <div className="bg-amber-100 p-2 rounded-full"><KeyRound size={20} className="text-amber-600" /></div>
              <div>
                <h2 className="font-bold text-gray-800">Reset Password</h2>
                <p className="text-sm text-gray-500">{users.find(u => u.id === resetTarget)?.name}</p>
              </div>
            </div>
            <div className="mb-4">
              <label className="block text-sm font-semibold text-gray-700 mb-1">New Password</label>
              <div className="relative">
                <input
                  type={showNewPw ? 'text' : 'password'}
                  value={newPassword}
                  onChange={e => setNewPassword(e.target.value)}
                  className="w-full p-2.5 pr-10 border rounded-lg focus:ring-2 focus:ring-primary outline-none"
                  placeholder="Enter new password"
                  autoFocus
                />
                <button type="button" onClick={() => setShowNewPw(!showNewPw)} className="absolute right-3 top-3 text-gray-400 hover:text-gray-600">
                  {showNewPw ? <EyeOff size={18} /> : <Eye size={18} />}
                </button>
              </div>
              {newPassword && (
                <div className="mt-2">
                  <div className="flex gap-1 h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                    {[1, 2, 3, 4].map((level) => (
                      <div key={level} className={`h-full flex-1 ${checkPasswordStrength(newPassword).score >= level ? checkPasswordStrength(newPassword).color : 'bg-transparent'}`} />
                    ))}
                  </div>
                  <p className={`text-xs mt-1 font-medium text-right ${checkPasswordStrength(newPassword).color.replace('bg-', 'text-')}`}>
                    {checkPasswordStrength(newPassword).text}
                  </p>
                </div>
              )}
            </div>
            <div className="flex gap-3">
              <button onClick={() => setResetTarget(null)} className="flex-1 border py-2.5 rounded-lg text-gray-700 hover:bg-gray-50 font-medium">Cancel</button>
              <button onClick={handleResetPassword} disabled={!newPassword.trim()} className="flex-1 bg-amber-500 hover:bg-amber-600 text-white py-2.5 rounded-lg font-bold transition disabled:opacity-50 flex items-center justify-center gap-2 active:scale-95">
                <ShieldCheck size={18} /> Reset
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit User Modal */}
      {editTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => !isSavingEdit && setEditTarget(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-5">
              <div className="bg-blue-100 p-2 rounded-full"><Edit2 size={20} className="text-blue-600" /></div>
              <h2 className="font-bold text-gray-800 text-lg">Edit User</h2>
            </div>
            <form onSubmit={handleSaveEdit} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Full Name *</label>
                <input type="text" required value={editForm.name} onChange={e => setEditForm(f => ({ ...f, name: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" placeholder="e.g. Jane Doe" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Role</label>
                <select value={editForm.role} onChange={e => setEditForm(f => ({ ...f, role: e.target.value as 'ADMIN' | 'CASHIER' | 'MANAGER' }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none bg-white">
                  <option value="CASHIER">Cashier</option>
                  <option value="MANAGER">Manager</option>
                  <option value="ADMIN">Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Branch</label>
                <select value={editForm.branchId} onChange={e => setEditForm(f => ({ ...f, branchId: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none bg-white">
                  {!branches.find(b => b.id === 'main') && <option value="main">Main Branch</option>}
                  {branches.map(b => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div className="flex items-center justify-between p-3 border rounded-lg bg-gray-50 mt-2">
                <span className="font-semibold text-sm text-gray-700">Account Active</span>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" checked={editForm.isActive} onChange={e => setEditForm(f => ({ ...f, isActive: e.target.checked }))} className="sr-only peer" />
                  <div className="w-9 h-5 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-primary"></div>
                </label>
              </div>
              <div className="flex items-center justify-between p-3 border rounded-lg bg-red-50/60 mt-2">
                <div>
                  <span className="font-semibold text-sm text-red-700 block">Suspend Account</span>
                  <span className="text-xs text-red-500">Blocks this user from logging in immediately</span>
                </div>
                <label className="relative inline-flex items-center cursor-pointer">
                  <input type="checkbox" checked={editForm.isSuspended} onChange={e => setEditForm(f => ({ ...f, isSuspended: e.target.checked, ...(e.target.checked ? { isActive: false } : {}) }))} className="sr-only peer" />
                  <div className="w-9 h-5 bg-gray-300 peer-focus:outline-none rounded-full peer peer-checked:after:translate-x-full peer-checked:after:border-white after:content-[''] after:absolute after:top-[2px] after:left-[2px] after:bg-white after:border-gray-300 after:border after:rounded-full after:h-4 after:w-4 after:transition-all peer-checked:bg-red-600"></div>
                </label>
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" disabled={isSavingEdit} onClick={() => setEditTarget(null)} className="flex-1 border py-2.5 rounded-lg text-gray-700 hover:bg-gray-50 font-medium disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={isSavingEdit || !editForm.name.trim()} className="flex-1 bg-primary hover:bg-blue-700 text-white py-2.5 rounded-lg font-bold transition active:scale-95 disabled:opacity-50 flex items-center justify-center">
                  {isSavingEdit ? <Loader2 size={18} className="animate-spin" /> : 'Save Changes'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Warn User Modal */}
      {warnTarget && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => !isSendingWarn && setWarnTarget(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-5">
              <div className="bg-amber-100 p-2 rounded-full"><BellRing size={20} className="text-amber-600" /></div>
              <div>
                <h2 className="font-bold text-gray-800 text-lg">Issue Warning</h2>
                <p className="text-sm text-gray-500">To {warnTarget.name}</p>
              </div>
            </div>
            <form onSubmit={handleSendWarn} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Warning Message *</label>
                <textarea 
                  required 
                  rows={4}
                  value={warnMessage} 
                  onChange={e => setWarnMessage(e.target.value)} 
                  className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none resize-none" 
                  placeholder="Describe the reason for this warning..." 
                />
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" disabled={isSendingWarn} onClick={() => setWarnTarget(null)} className="flex-1 border py-2.5 rounded-lg text-gray-700 hover:bg-gray-50 font-medium disabled:opacity-50">Cancel</button>
                <button type="submit" disabled={isSendingWarn || !warnMessage.trim()} className="flex-1 bg-amber-500 hover:bg-amber-600 text-white py-2.5 rounded-lg font-bold transition active:scale-95 disabled:opacity-50 flex items-center justify-center">
                  {isSendingWarn ? <Loader2 size={18} className="animate-spin" /> : 'Send Warning'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Add User Modal */}
      {showAddUser && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => setShowAddUser(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-sm p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-5">
              <div className="bg-blue-100 p-2 rounded-full"><Users size={20} className="text-blue-600" /></div>
              <h2 className="font-bold text-gray-800 text-lg">Add New User</h2>
            </div>
            <form onSubmit={handleAddUser} className="space-y-4">
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Full Name *</label>
                <input type="text" required value={newUserForm.name} onChange={e => setNewUserForm(f => ({ ...f, name: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" placeholder="e.g. Jane Doe" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Email (Login) *</label>
                <input type="email" required value={newUserForm.email} onChange={e => setNewUserForm(f => ({ ...f, email: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none" placeholder="e.g. jane@example.com" />
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Role</label>
                <select value={newUserForm.role} onChange={e => setNewUserForm(f => ({ ...f, role: e.target.value as 'ADMIN' | 'CASHIER' | 'MANAGER' }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none bg-white">
                  <option value="CASHIER">Cashier</option>
                  <option value="MANAGER">Manager</option>
                  <option value="ADMIN">Admin</option>
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Branch</label>
                <select value={newUserForm.branchId} onChange={e => setNewUserForm(f => ({ ...f, branchId: e.target.value }))} className="w-full p-2.5 border rounded-lg focus:ring-2 focus:ring-primary outline-none bg-white">
                  {!branches.find(b => b.id === 'main') && <option value="main">Main Branch</option>}
                  {branches.map(b => (
                    <option key={b.id} value={b.id}>{b.name}</option>
                  ))}
                </select>
              </div>
              <div>
                <label className="block text-sm font-semibold text-gray-700 mb-1">Password *</label>
                <div className="relative">
                  <input type={showAddPw ? 'text' : 'password'} required value={newUserForm.password} onChange={e => setNewUserForm(f => ({ ...f, password: e.target.value }))} className="w-full p-2.5 pr-10 border rounded-lg focus:ring-2 focus:ring-primary outline-none" placeholder="Set initial password" />
                  <button type="button" onClick={() => setShowAddPw(!showAddPw)} className="absolute right-3 top-3 text-gray-400 hover:text-gray-600">
                    {showAddPw ? <EyeOff size={18} /> : <Eye size={18} />}
                  </button>
                </div>
                {newUserForm.password && (
                  <div className="mt-2">
                    <div className="flex gap-1 h-1.5 w-full bg-gray-100 rounded-full overflow-hidden">
                      {[1, 2, 3, 4].map((level) => (
                        <div key={level} className={`h-full flex-1 ${checkPasswordStrength(newUserForm.password).score >= level ? checkPasswordStrength(newUserForm.password).color : 'bg-transparent'}`} />
                      ))}
                    </div>
                    <p className={`text-xs mt-1 font-medium text-right ${checkPasswordStrength(newUserForm.password).color.replace('bg-', 'text-')}`}>
                      {checkPasswordStrength(newUserForm.password).text}
                    </p>
                  </div>
                )}
              </div>
              <div className="flex gap-3 pt-2">
                <button type="button" onClick={() => setShowAddUser(false)} className="flex-1 border py-2.5 rounded-lg text-gray-700 hover:bg-gray-50 font-medium">Cancel</button>
                <button type="submit" className="flex-1 bg-primary hover:bg-blue-700 text-white py-2.5 rounded-lg font-bold transition active:scale-95">Add User</button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Data Reset / Time-Range Purge Modal */}
      {showResetModal && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => !isResetting && setShowResetModal(false)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6 max-h-[90vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="bg-red-100 p-2 rounded-full"><AlertTriangle size={20} className="text-red-600" /></div>
              <div>
                <h2 className="font-bold text-gray-800 text-lg">Delete Business Data</h2>
                <p className="text-xs text-gray-500">Choose a specific time range or full reset</p>
              </div>
            </div>

            <div className="grid grid-cols-2 gap-2 p-1 rounded-xl bg-gray-100 mb-4 text-xs font-bold">
              <button
                type="button"
                onClick={() => {
                  setResetScope('range');
                  setResetOptions((o) => ({
                    ...o,
                    inventory: false,
                    employees: false,
                    stationeryServices: false,
                    storefrontAnalytics: false,
                  }));
                }}
                className={`py-2 rounded-lg transition cursor-pointer ${resetScope === 'range' ? 'bg-white text-gray-900 shadow-2xs' : 'text-gray-600'}`}
              >
                Specific Time Range
              </button>
              <button
                type="button"
                onClick={() => setResetScope('all')}
                className={`py-2 rounded-lg transition cursor-pointer ${resetScope === 'all' ? 'bg-white text-red-700 shadow-2xs' : 'text-gray-600'}`}
              >
                All Time (Full Reset)
              </button>
            </div>

            {resetScope === 'range' && (
              <div className="grid grid-cols-2 gap-3 mb-4 p-3 rounded-xl bg-slate-50 border border-slate-200 text-xs">
                <div>
                  <label className="block font-bold text-gray-700 mb-1">From Date</label>
                  <input type="date" value={resetStartDate} onChange={(e) => setResetStartDate(e.target.value)} className="w-full p-2 border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">From Time</label>
                  <input type="time" value={resetStartTime} onChange={(e) => setResetStartTime(e.target.value)} className="w-full p-2 border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">To Date</label>
                  <input type="date" value={resetEndDate} onChange={(e) => setResetEndDate(e.target.value)} className="w-full p-2 border rounded-lg bg-white" />
                </div>
                <div>
                  <label className="block font-bold text-gray-700 mb-1">To Time</label>
                  <input type="time" value={resetEndTime} onChange={(e) => setResetEndTime(e.target.value)} className="w-full p-2 border rounded-lg bg-white" />
                </div>
              </div>
            )}

            <div className="flex items-center justify-between mb-2">
              <p className="text-xs font-semibold text-gray-600">Select collections to permanently delete:</p>
              {resetScope === 'all' && (
                <button
                  type="button"
                  onClick={() => {
                    const allSelected = Object.values(resetOptions).every(Boolean);
                    const nextVal = !allSelected;
                    setResetOptions({
                      sales: nextVal,
                      expenses: nextVal,
                      inventory: nextVal,
                      auditLogs: nextVal,
                      onlineOrders: nextVal,
                      employees: nextVal,
                      stationeryServices: nextVal,
                      mraPayments: nextVal,
                      storefrontAnalytics: nextVal,
                    });
                  }}
                  className="text-[11px] font-bold text-red-600 hover:underline cursor-pointer !min-h-[28px]"
                >
                  {Object.values(resetOptions).every(Boolean) ? 'Unselect All' : 'Select All (Start Afresh)'}
                </button>
              )}
            </div>
            <div className="space-y-2 mb-4">
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-gray-50 border">
                <input type="checkbox" checked={resetOptions.sales} onChange={e => setResetOptions(o => ({...o, sales: e.target.checked}))} className="w-4 h-4 text-primary" />
                <span className="font-medium text-sm text-gray-700">Sales &amp; Credit Records</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-gray-50 border">
                <input type="checkbox" checked={resetOptions.expenses} onChange={e => setResetOptions(o => ({...o, expenses: e.target.checked}))} className="w-4 h-4 text-primary" />
                <span className="font-medium text-sm text-gray-700">Expenses</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-gray-50 border">
                <input type="checkbox" checked={resetOptions.onlineOrders} onChange={e => setResetOptions(o => ({...o, onlineOrders: e.target.checked}))} className="w-4 h-4 text-primary" />
                <span className="font-medium text-sm text-gray-700">Online Storefront Orders</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-gray-50 border">
                <input type="checkbox" checked={resetOptions.mraPayments} onChange={e => setResetOptions(o => ({...o, mraPayments: e.target.checked}))} className="w-4 h-4 text-primary" />
                <span className="font-medium text-sm text-gray-700">MRA Tax Payments</span>
              </label>
              <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-gray-50 border">
                <input type="checkbox" checked={resetOptions.auditLogs} onChange={e => setResetOptions(o => ({...o, auditLogs: e.target.checked}))} className="w-4 h-4 text-primary" />
                <span className="font-medium text-sm text-gray-700">Audit Logs</span>
              </label>
              {resetScope === 'all' && (
                <>
                  <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-red-50 border border-red-100 bg-red-50/30">
                    <input type="checkbox" checked={resetOptions.inventory} onChange={e => setResetOptions(o => ({...o, inventory: e.target.checked}))} className="w-4 h-4 text-red-600" />
                    <span className="font-medium text-sm text-red-700">Inventory &amp; Products (Full Catalog)</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-red-50 border border-red-100 bg-red-50/30">
                    <input type="checkbox" checked={resetOptions.stationeryServices} onChange={e => setResetOptions(o => ({...o, stationeryServices: e.target.checked}))} className="w-4 h-4 text-red-600" />
                    <span className="font-medium text-sm text-red-700">Stationery Services</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-red-50 border border-red-100 bg-red-50/30">
                    <input type="checkbox" checked={resetOptions.employees} onChange={e => setResetOptions(o => ({...o, employees: e.target.checked}))} className="w-4 h-4 text-red-600" />
                    <span className="font-medium text-sm text-red-700">Employees &amp; Payroll History</span>
                  </label>
                  <label className="flex items-center gap-3 cursor-pointer p-2 rounded hover:bg-red-50 border border-red-100 bg-red-50/30">
                    <input type="checkbox" checked={resetOptions.storefrontAnalytics} onChange={e => setResetOptions(o => ({...o, storefrontAnalytics: e.target.checked}))} className="w-4 h-4 text-red-600" />
                    <span className="font-medium text-sm text-red-700">Storefront Visitor Analytics</span>
                  </label>
                </>
              )}
            </div>

            <label className="flex items-center gap-2.5 p-2.5 rounded-xl bg-blue-50 border border-blue-200 text-xs text-blue-900 font-semibold mb-4 cursor-pointer">
              <input
                type="checkbox"
                checked={autoBackupBeforeReset}
                onChange={(e) => setAutoBackupBeforeReset(e.target.checked)}
                className="w-4 h-4 text-blue-600"
              />
              <span>Auto-download JSON backup before deleting (Recommended)</span>
            </label>

            <div className="mb-4">
              <label className="block text-xs font-bold text-gray-700 mb-1">
                Type <span className="font-mono text-red-600">DELETE</span> to permanently erase selected records:
              </label>
              <input
                type="text"
                value={resetConfirmText}
                onChange={(e) => setResetConfirmText(e.target.value)}
                placeholder="DELETE"
                className="w-full p-2.5 border rounded-lg font-mono text-xs focus:ring-2 focus:ring-red-500 outline-none"
              />
            </div>

            <div className="flex gap-3">
              <button type="button" disabled={isResetting} onClick={() => setShowResetModal(false)} className="flex-1 border py-2.5 rounded-lg text-gray-700 hover:bg-gray-50 font-medium disabled:opacity-50">Cancel</button>
              <button
                type="button"
                disabled={
                  isResetting ||
                  resetConfirmText.trim().toUpperCase() !== 'DELETE' ||
                  !Object.entries(resetOptions).some(([k, v]) => v && (resetScope === 'all' || !['inventory', 'employees', 'stationeryServices', 'storefrontAnalytics'].includes(k)))
                }
                onClick={executeReset}
                className="flex-1 bg-red-600 hover:bg-red-700 text-white py-2.5 rounded-lg font-bold transition flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95"
              >
                {isResetting ? <Loader2 size={18} className="animate-spin" /> : <Trash2 size={18} />}
                <span>{resetScope === 'range' ? 'Delete Range' : 'Reset Selected'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Restore Uploaded JSON Backup Confirmation Modal */}
      {backupRestorePreview && (
        <div className="fixed inset-0 bg-black/50 flex items-center justify-center z-50 p-4" onClick={() => !isImportingBackup && setBackupRestorePreview(null)}>
          <div className="bg-white rounded-xl shadow-2xl w-full max-w-md p-6" onClick={(e) => e.stopPropagation()}>
            <div className="flex items-center gap-3 mb-4">
              <div className="bg-green-100 p-2 rounded-full"><Upload size={20} className="text-green-700" /></div>
              <div>
                <h2 className="font-bold text-gray-800 text-lg">Restore From Backup</h2>
                <p className="text-xs text-gray-500">{backupRestorePreview.fileName}</p>
              </div>
            </div>

            <div className="p-3.5 rounded-xl bg-slate-50 border border-slate-200 text-xs space-y-1.5 mb-4">
              <div className="font-bold text-gray-900 text-sm">{backupRestorePreview.businessName}</div>
              <div className="text-gray-500">Exported: {backupRestorePreview.exportedAt}</div>
              <div className="grid grid-cols-2 gap-1.5 pt-1 text-gray-700 font-medium">
                <span>Products: <strong>{backupRestorePreview.counts.products}</strong></span>
                <span>Sales: <strong>{backupRestorePreview.counts.sales}</strong></span>
                <span>Expenses: <strong>{backupRestorePreview.counts.expenses}</strong></span>
                <span>Employees: <strong>{backupRestorePreview.counts.employees}</strong></span>
                <span>Branches: <strong>{backupRestorePreview.counts.branches}</strong></span>
              </div>
            </div>

            <p className="text-xs text-gray-600 mb-5 leading-relaxed">
              This will restore and merge all records from the uploaded JSON backup directly into your cloud shop database so every terminal stays in sync.
            </p>

            <div className="flex gap-3">
              <button
                type="button"
                disabled={isImportingBackup}
                onClick={() => setBackupRestorePreview(null)}
                className="flex-1 border py-2.5 rounded-lg text-gray-700 hover:bg-gray-50 font-medium disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isImportingBackup}
                onClick={confirmRestoreUploadedBackup}
                className="flex-1 bg-green-600 hover:bg-green-700 text-white py-2.5 rounded-lg font-bold transition flex items-center justify-center gap-2 disabled:opacity-50 active:scale-95"
              >
                {isImportingBackup ? <Loader2 size={18} className="animate-spin" /> : <Upload size={18} />}
                <span>{isImportingBackup ? 'Restoring...' : 'Restore Now'}</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {showProfilePhotoModal && (
        <ProfilePhotoModal
          isOpen={showProfilePhotoModal}
          onClose={() => setShowProfilePhotoModal(false)}
        />
      )}
    </div>
  );
}
