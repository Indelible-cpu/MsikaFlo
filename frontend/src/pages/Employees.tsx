import { useState, useEffect, useMemo, useRef } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Users, UserPlus, CheckCircle, Clock, Banknote, RotateCcw, PlusCircle,
  Trash2, Edit, Camera, Upload, Eye, X, Phone,
  ShieldCheck, HeartHandshake, FileText, Search, Image as ImageIcon, History,
  AlertCircle, Calendar
} from 'lucide-react';
import { useEmployeeStore, useExpenseStore, type Employee } from '../store/dataStore';
import { useSettingsStore } from '../store/settingsStore';
import { uploadTenantMedia } from '../services/mediaService';
import MediaImage from '../components/MediaImage';
import CameraCaptureModal from '../components/CameraCaptureModal';
import { toast } from 'sonner';

export default function Employees() {
  const navigate = useNavigate();
  const {
    employees, isLoading, loadEmployees, addEmployee, updateEmployee,
    updateStatus, recordAdvancePay, recordSalaryPay, clearAdvancePay,
    restoreClearedAdvancePay, deleteEmployee, getTotalAdvancePay,
    loadSalaryHistory
  } = useEmployeeStore();
  const { loadExpenses } = useExpenseStore();
  const settings = useSettingsStore();

  useEffect(() => {
    loadEmployees();
    loadExpenses();
  }, []);

  // Filter / Search state
  const [searchTerm, setSearchTerm] = useState('');
  const [statusFilter, setStatusFilter] = useState<'ALL' | 'PRESENT' | 'ABSENT' | 'LEAVE'>('ALL');

  // Add / Edit Modal state
  const [showAddModal, setShowAddModal] = useState(false);
  const [activeFormTab, setActiveFormTab] = useState<'basic' | 'identity' | 'kin'>('basic');
  const [editingEmpId, setEditingEmpId] = useState<string | null>(null);
  const [isSubmitting, setIsSubmitting] = useState(false);

  // Form Fields
  const [newFirstName, setNewFirstName] = useState('');
  const [newLastName, setNewLastName] = useState('');
  const [newPhone, setNewPhone] = useState('');
  const [newEmail, setNewEmail] = useState('');
  const [newRole, setNewRole] = useState('Cashier');
  const [newSalary, setNewSalary] = useState('');
  const [newAddress, setNewAddress] = useState('');
  const [newDateOfBirth, setNewDateOfBirth] = useState('');
  const [newDateJoined, setNewDateJoined] = useState(new Date().toISOString().slice(0, 10));

  // Identification & Photos
  const [photoPreview, setPhotoPreview] = useState<string>('');
  const [idCardPreview, setIdCardPreview] = useState<string>('');
  const [newIdNumber, setNewIdNumber] = useState('');

  // Next of Kin
  const [newNextOfKinName, setNewNextOfKinName] = useState('');
  const [newNextOfKinRelationship, setNewNextOfKinRelationship] = useState('Spouse');
  const [newNextOfKinPhone, setNewNextOfKinPhone] = useState('');
  const [newNextOfKinAddress, setNewNextOfKinAddress] = useState('');

  // Camera Capture Modal state
  const [cameraModalConfig, setCameraModalConfig] = useState<{
    isOpen: boolean;
    title: string;
    mode: 'portrait' | 'document';
    target: 'photo' | 'idCard';
  }>({
    isOpen: false,
    title: '',
    mode: 'portrait',
    target: 'photo',
  });


  // Advance Pay Modal state
  const [selectedEmpForAdvance, setSelectedEmpForAdvance] = useState<Employee | null>(null);
  const [advanceAmount, setAdvanceAmount] = useState('');
  const [advanceNotes, setAdvanceNotes] = useState('');
  const [isSubmittingAdvance, setIsSubmittingAdvance] = useState(false);

  // Salary Pay Modal state
  const [selectedEmpForSalary, setSelectedEmpForSalary] = useState<Employee | null>(null);
  const [salaryMonth, setSalaryMonth] = useState('');
  const [salaryGross, setSalaryGross] = useState('');
  const [salaryAdvanceDeduction, setSalaryAdvanceDeduction] = useState('');
  const [salaryPaymentMethod, setSalaryPaymentMethod] = useState('CASH');
  const [salaryNotes, setSalaryNotes] = useState('');
  const [isSubmittingSalary, setIsSubmittingSalary] = useState(false);

  // Hidden file inputs
  const photoFileInputRef = useRef<HTMLInputElement>(null);
  const idCardFileInputRef = useRef<HTMLInputElement>(null);

  // Filtered employees
  const filteredEmployees = useMemo(() => {
    return employees.filter(emp => {
      const matchesStatus = statusFilter === 'ALL' || emp.status === statusFilter;
      const search = searchTerm.toLowerCase().trim();
      if (!search) return matchesStatus;

      const fullName = `${emp.firstName} ${emp.lastName}`.toLowerCase();
      const phone = (emp.phone || '').toLowerCase();
      const role = (emp.role || '').toLowerCase();
      const idNum = (emp.idNumber || '').toLowerCase();
      const kinName = (emp.nextOfKinName || '').toLowerCase();

      const matchesSearch = fullName.includes(search) ||
        phone.includes(search) ||
        role.includes(search) ||
        idNum.includes(search) ||
        kinName.includes(search);

      return matchesStatus && matchesSearch;
    });
  }, [employees, searchTerm, statusFilter]);

  const openAddModal = () => {
    setEditingEmpId(null);
    setNewFirstName('');
    setNewLastName('');
    setNewPhone('');
    setNewEmail('');
    setNewRole('Cashier');
    setNewSalary('');
    setNewAddress('');
    setNewDateOfBirth('');
    setNewDateJoined(new Date().toISOString().slice(0, 10));
    setPhotoPreview('');
    setIdCardPreview('');
    setNewIdNumber('');
    setNewNextOfKinName('');
    setNewNextOfKinRelationship('Spouse');
    setNewNextOfKinPhone('');
    setNewNextOfKinAddress('');
    setActiveFormTab('basic');
    setShowAddModal(true);
  };

  const openEditModal = (emp: Employee) => {
    setEditingEmpId(emp.id);
    setNewFirstName(emp.firstName || '');
    setNewLastName(emp.lastName || '');
    setNewPhone(emp.phone || '');
    setNewEmail(emp.email || '');
    setNewRole(emp.role || 'Cashier');
    setNewSalary(emp.salary ? emp.salary.toString() : '');
    setNewAddress(emp.address || '');
    setNewDateOfBirth(emp.dateOfBirth || '');
    setNewDateJoined(emp.dateJoined || '');
    setPhotoPreview(emp.photoUrl || '');
    setIdCardPreview(emp.idCardUrl || '');
    setNewIdNumber(emp.idNumber || '');
    setNewNextOfKinName(emp.nextOfKinName || '');
    setNewNextOfKinRelationship(emp.nextOfKinRelationship || 'Spouse');
    setNewNextOfKinPhone(emp.nextOfKinPhone || '');
    setNewNextOfKinAddress(emp.nextOfKinAddress || '');
    setActiveFormTab('basic');
    setShowAddModal(true);
  };

  // Image compression helper (keeps Firestore documents ultralight ~30-60KB)
  const compressImage = (dataUrl: string, maxDimension: number = 800, quality: number = 0.75): Promise<string> => {
    return new Promise((resolve) => {
      const img = new Image();
      img.onload = () => {
        let width = img.width;
        let height = img.height;
        if (width > maxDimension || height > maxDimension) {
          if (width > height) {
            height = Math.round((height * maxDimension) / width);
            width = maxDimension;
          } else {
            width = Math.round((width * maxDimension) / height);
            height = maxDimension;
          }
        }
        const canvas = document.createElement('canvas');
        canvas.width = width;
        canvas.height = height;
        const ctx = canvas.getContext('2d');
        if (!ctx) return resolve(dataUrl);
        ctx.drawImage(img, 0, 0, width, height);
        resolve(canvas.toDataURL('image/jpeg', quality));
      };
      img.onerror = () => resolve(dataUrl);
      img.src = dataUrl;
    });
  };

  // Helper for image upload to Firebase Storage with Firestore fallback
  const uploadImageIfDataUrl = async (dataUrl: string, assetId: string, isDoc: boolean = false): Promise<string> => {
    if (!dataUrl || !dataUrl.startsWith('data:')) {
      return dataUrl; // Already a remote URL, media:// ref, or empty
    }
    return uploadTenantMedia(dataUrl, 'employees', assetId, isDoc ? 900 : 500);
  };

  // Handle local file picking for Photo & ID card
  const handleFileSelect = (e: React.ChangeEvent<HTMLInputElement>, target: 'photo' | 'idCard') => {
    const file = e.target.files?.[0];
    if (!file) return;

    if (file.size > 12 * 1024 * 1024) {
      toast.error('File too large', { description: 'Please choose an image under 12MB.' });
      return;
    }

    const reader = new FileReader();
    reader.onload = async () => {
      if (typeof reader.result === 'string') {
        const compressed = await compressImage(reader.result, target === 'photo' ? 500 : 900, 0.75);
        if (target === 'photo') {
          setPhotoPreview(compressed);
        } else {
          setIdCardPreview(compressed);
        }
      }
    };
    reader.readAsDataURL(file);
    e.target.value = ''; // Reset input
  };

  const handleOpenLiveCamera = (target: 'photo' | 'idCard') => {
    setCameraModalConfig({
      isOpen: true,
      title: target === 'photo' ? 'Take Employee Portrait' : 'Take ID Card / Document Photo',
      mode: target === 'photo' ? 'portrait' : 'document',
      target,
    });
  };

  const handleCameraCapture = (imageDataUrl: string) => {
    if (cameraModalConfig.target === 'photo') {
      setPhotoPreview(imageDataUrl);
      toast.success('Portrait photo captured!');
    } else {
      setIdCardPreview(imageDataUrl);
      toast.success('ID document photo captured!');
    }
  };

  const handleSaveEmployee = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!newFirstName.trim() || !newLastName.trim()) {
      toast.error('Please provide both first name and last name.');
      setActiveFormTab('basic');
      return;
    }

    setIsSubmitting(true);
    try {
      const tempId = editingEmpId || `emp_${Date.now()}`;

      // Upload photos if newly captured/picked via zero-egress mediaService
      const finalPhotoUrl = await uploadImageIfDataUrl(photoPreview, `${tempId}_photo`, false);
      const finalIdCardUrl = await uploadImageIfDataUrl(idCardPreview, `${tempId}_idcard`, true);

      const employeePayload = {
        firstName: newFirstName.trim(),
        lastName: newLastName.trim(),
        phone: newPhone.trim(),
        email: newEmail.trim(),
        role: newRole,
        salary: Number(newSalary) || 0,
        address: newAddress.trim(),
        dateOfBirth: newDateOfBirth,
        dateJoined: newDateJoined,
        photoUrl: finalPhotoUrl,
        idCardUrl: finalIdCardUrl,
        idNumber: newIdNumber.trim(),
        nextOfKinName: newNextOfKinName.trim(),
        nextOfKinRelationship: newNextOfKinRelationship,
        nextOfKinPhone: newNextOfKinPhone.trim(),
        nextOfKinAddress: newNextOfKinAddress.trim(),
      };

      if (editingEmpId) {
        await updateEmployee(editingEmpId, employeePayload);
        toast.success(`Employee ${newFirstName} updated successfully.`);
      } else {
        await addEmployee({
          ...employeePayload,
          status: 'PRESENT',
          advancePay: 0,
        });
        toast.success(`Employee ${newFirstName} ${newLastName} added successfully.`);
      }

      setShowAddModal(false);
      setEditingEmpId(null);
    } catch (err: any) {
      console.error(err);
      toast.error('Failed to save employee', { description: err.message });
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleToggleStatus = (id: string, current: string) => {
    const next = current === 'PRESENT' ? 'ABSENT' : current === 'ABSENT' ? 'LEAVE' : 'PRESENT';
    updateStatus(id, next);
    toast.info(`Attendance status updated to ${next}`);
  };

  const handleRecordAdvance = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmpForAdvance || !advanceAmount || Number(advanceAmount) <= 0) {
      toast.error('Please enter a valid advance pay amount.');
      return;
    }

    setIsSubmittingAdvance(true);
    try {
      await recordAdvancePay(selectedEmpForAdvance.id, Number(advanceAmount), advanceNotes);
      toast.success(`Advance pay of ${settings.currency} ${Number(advanceAmount).toLocaleString()} recorded for ${selectedEmpForAdvance.firstName}!`, {
        description: 'Logged to expenses automatically.'
      });
      setSelectedEmpForAdvance(null);
      setAdvanceAmount('');
      setAdvanceNotes('');
    } catch (err: any) {
      toast.error('Failed to record advance pay', { description: err.message });
    } finally {
      setIsSubmittingAdvance(false);
    }
  };

  const openSalaryModal = (emp: Employee) => {
    loadSalaryHistory(emp.id);
    setSelectedEmpForSalary(emp);
    const today = new Date();
    let defaultMonth = '';
    // In payroll practice, early in the month (day <= 15) settles the previous month's salary
    if (today.getDate() <= 15) {
      const prev = new Date(today.getFullYear(), today.getMonth() - 1, 1);
      defaultMonth = `${prev.getFullYear()}-${String(prev.getMonth() + 1).padStart(2, '0')}`;
    } else {
      defaultMonth = `${today.getFullYear()}-${String(today.getMonth() + 1).padStart(2, '0')}`;
    }
    setSalaryMonth(defaultMonth);
    const baseSal = emp.salary || 0;
    const currentAdv = Math.max(0, emp.advancePay || 0);
    setSalaryGross(String(baseSal));
    setSalaryAdvanceDeduction(String(Math.min(baseSal, currentAdv)));
    setSalaryPaymentMethod('CASH');
    setSalaryNotes('');
  };

  const handleRecordSalary = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!selectedEmpForSalary) return;

    const gross = Number(salaryGross) || selectedEmpForSalary.salary;
    const advDeduct = Number(salaryAdvanceDeduction) || 0;
    const netAmount = Math.max(0, gross - advDeduct);

    setIsSubmittingSalary(true);
    try {
      await recordSalaryPay(
        selectedEmpForSalary.id,
        netAmount,
        salaryNotes,
        salaryPaymentMethod,
        salaryMonth,
        gross,
        advDeduct
      );
      toast.success(`Salary payment of ${settings.currency} ${netAmount.toLocaleString()} recorded for ${selectedEmpForSalary.firstName}!`, {
        description: `Period: ${salaryMonth}. Logged to expenses automatically.`
      });
      setSelectedEmpForSalary(null);
      setSalaryNotes('');
    } catch (err: any) {
      toast.error('Failed to record salary', { description: err.message });
    } finally {
      setIsSubmittingSalary(false);
    }
  };

  const handleClearAdvance = async (emp: Employee) => {
    if (!emp.advancePay || emp.advancePay <= 0) return;
    const oldBalance = emp.advancePay;
    toast(`Reset advance pay balance (${settings.currency} ${oldBalance.toLocaleString()}) for ${emp.firstName}?`, {
      action: {
        label: 'Confirm Reset',
        onClick: async () => {
          await clearAdvancePay(emp.id);
          toast.success(`Advance pay balance cleared for ${emp.firstName}.`, {
            action: {
              label: 'Undo',
              onClick: async () => {
                await restoreClearedAdvancePay(emp.id);
                toast.success(`Restored advance balance of ${settings.currency} ${oldBalance.toLocaleString()} for ${emp.firstName}`);
              }
            }
          });
        }
      },
      cancel: { label: 'Cancel', onClick: () => {} }
    });
  };

  const handleDelete = (emp: Employee) => {
    toast(`Remove employee "${emp.firstName} ${emp.lastName}"?`, {
      action: {
        label: 'Remove',
        onClick: () => {
          deleteEmployee(emp.id);
          toast.success(`Employee "${emp.firstName} ${emp.lastName}" removed.`);
        }
      },
      cancel: { label: 'Cancel', onClick: () => {} }
    });
  };

  // Navigate to dedicated employee profile page
  const openProfile = (emp: Employee) => {
    navigate(`/employees/${emp.id}`);
  };

  // Navigate to dedicated payroll & payment history page
  const openHistoryModal = (emp: Employee, tab?: 'advances' | 'salaries' | 'statement') => {
    navigate(tab ? `/employees/${emp.id}/history?tab=${tab}` : `/employees/${emp.id}/history`);
  };

  return (
    <div className="p-1.5 sm:p-3 md:p-8 bg-background min-h-full pb-24">
      {/* Hidden File Inputs */}
      <input
        type="file"
        ref={photoFileInputRef}
        accept="image/*"
        className="hidden"
        onChange={e => handleFileSelect(e, 'photo')}
      />
      <input
        type="file"
        ref={idCardFileInputRef}
        accept="image/*,application/pdf"
        className="hidden"
        onChange={e => handleFileSelect(e, 'idCard')}
      />

      {/* Header */}
      <div className="flex flex-col sm:flex-row sm:justify-between sm:items-center gap-3 mb-4 sm:mb-6">
        <div>
          <h1 className="text-xl sm:text-2xl md:text-3xl font-bold text-foreground">Employee &amp; HR Management</h1>
          <p className="text-gray-500 text-xs sm:text-sm mt-0.5 sm:mt-1">
            Staff directory, photo verification, ID records, Next of Kin, attendance &amp; payroll.
          </p>
        </div>
        <div className="flex items-center gap-2 self-start flex-wrap">
          <button
            type="button"
            onClick={() => {
              if (employees.length > 0) {
                navigate(`/employees/${employees[0].id}/payslip`);
              }
            }}
            className="bg-blue-600 text-white px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-xl font-semibold hover:bg-blue-700 flex items-center gap-2 transition shadow-sm text-xs sm:text-sm cursor-pointer"
            title="Generate a separate Monthly Payslip document"
          >
            <FileText size={18} /> Generate Payslip
          </button>
          <button
            onClick={openAddModal}
            className="bg-primary text-white px-3.5 py-2 sm:px-4 sm:py-2.5 rounded-xl font-semibold hover:bg-blue-700 flex items-center gap-2 transition shadow-sm sm:shadow-md text-xs sm:text-sm"
          >
            <UserPlus size={18} /> Add Employee
          </button>
        </div>
      </div>

      {/* Summary Cards */}
      <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4 md:gap-6 mb-6">
        <div className="bg-card p-4 md:p-5 rounded-2xl border shadow-sm flex items-center gap-4">
          <div className="p-3 bg-blue-100 text-primary rounded-xl">
            <Users size={24} />
          </div>
          <div>
            <span className="text-gray-500 text-xs font-semibold uppercase tracking-wider">Total Staff</span>
            <h3 className="text-2xl font-bold mt-0.5">{employees.length}</h3>
          </div>
        </div>

        <div className="bg-card p-4 md:p-5 rounded-2xl border shadow-sm flex items-center gap-4">
          <div className="p-3 bg-green-100 text-green-700 rounded-xl">
            <CheckCircle size={24} />
          </div>
          <div>
            <span className="text-gray-500 text-xs font-semibold uppercase tracking-wider">Present Today</span>
            <h3 className="text-2xl font-bold text-green-700 mt-0.5">{employees.filter(e => e.status === 'PRESENT').length}</h3>
          </div>
        </div>

        <div className="bg-card p-4 md:p-5 rounded-2xl border shadow-sm flex items-center gap-4">
          <div className="p-3 bg-yellow-100 text-yellow-700 rounded-xl">
            <Clock size={24} />
          </div>
          <div>
            <span className="text-gray-500 text-xs font-semibold uppercase tracking-wider">On Leave / Absent</span>
            <h3 className="text-2xl font-bold text-yellow-700 mt-0.5">{employees.filter(e => e.status !== 'PRESENT').length}</h3>
          </div>
        </div>

        <div className="bg-card p-4 md:p-5 rounded-2xl border shadow-sm flex items-center gap-4">
          <div className="p-3 bg-amber-100 text-amber-800 rounded-xl">
            <Banknote size={24} />
          </div>
          <div>
            <span className="text-gray-500 text-xs font-semibold uppercase tracking-wider">Total Advances</span>
            <h3 className="text-2xl font-bold font-mono text-amber-900 mt-0.5">
              {settings.currency} {getTotalAdvancePay().toLocaleString()}
            </h3>
          </div>
        </div>
      </div>

      {/* Search & Filter Bar */}
      <div className="bg-card rounded-2xl border p-3 mb-6 shadow-sm flex flex-col sm:flex-row gap-3 items-stretch sm:items-center justify-between">
        <div className="relative flex-1">
          <Search size={18} className="absolute left-3.5 top-1/2 -translate-y-1/2 text-gray-400" />
          <input
            type="text"
            placeholder="Search employees by name, phone, role, ID number, or next of kin..."
            value={searchTerm}
            onChange={e => setSearchTerm(e.target.value)}
            className="w-full pl-10 pr-4 py-2 border rounded-xl bg-background text-sm focus:ring-2 focus:ring-primary outline-none"
          />
        </div>
        <div className="flex items-center gap-1 bg-muted/40 p-1 rounded-xl border self-start sm:self-auto">
          {(['ALL', 'PRESENT', 'ABSENT', 'LEAVE'] as const).map(tab => (
            <button
              key={tab}
              onClick={() => setStatusFilter(tab)}
              className={`px-3 py-1.5 rounded-lg text-xs font-semibold transition ${
                statusFilter === tab
                  ? 'bg-primary text-white shadow-sm'
                  : 'text-gray-600 hover:bg-muted'
              }`}
            >
              {tab === 'ALL' ? 'All' : tab === 'PRESENT' ? 'Present' : tab === 'ABSENT' ? 'Absent' : 'On Leave'}
            </button>
          ))}
        </div>
      </div>

      {/* Employee List */}
      <div className="space-y-3">
        {isLoading ? (
          <div className="bg-card rounded-2xl border p-12 text-center text-gray-500">
            <div className="flex flex-col items-center justify-center">
              <div className="w-10 h-10 border-4 border-blue-600 border-t-transparent rounded-full animate-spin mb-4" />
              <p className="text-lg font-medium text-gray-600">Loading staff records...</p>
            </div>
          </div>
        ) : filteredEmployees.length === 0 ? (
          <div className="bg-card rounded-2xl border p-12 text-center text-gray-500">
            <Users size={40} className="mx-auto mb-3 text-gray-400 opacity-60" />
            <h3 className="font-bold text-gray-700 text-base">No matching staff found</h3>
            <p className="text-sm text-gray-500 mt-1">
              {employees.length === 0
                ? 'Click "Add Employee" to register your first team member.'
                : 'Try adjusting your search terms or filter.'}
            </p>
          </div>
        ) : (
          filteredEmployees.map(emp => (
            <div
              key={emp.id}
              className="bg-card rounded-2xl border shadow-sm p-4 hover:border-primary/40 transition flex flex-col md:flex-row md:items-center justify-between gap-4"
            >
              {/* Employee Avatar & Basic Information */}
              <div className="flex items-start sm:items-center gap-4 min-w-0">
                {/* Photo / Avatar */}
                <div
                  onClick={() => openProfile(emp)}
                  className="relative cursor-pointer group flex-shrink-0"
                  title="Click to view full employee profile"
                >
                  {emp.photoUrl ? (
                    <MediaImage
                      src={emp.photoUrl}
                      alt={`${emp.firstName} ${emp.lastName}`}
                      className="w-14 h-14 rounded-2xl object-cover border-2 border-primary/20 group-hover:border-primary transition shadow-sm"
                    />
                  ) : (
                    <div className="w-14 h-14 rounded-2xl bg-gradient-to-tr from-blue-600 to-indigo-600 text-white font-bold text-lg flex items-center justify-center shadow-sm group-hover:scale-105 transition">
                      {emp.firstName?.[0]?.toUpperCase()}{emp.lastName?.[0]?.toUpperCase()}
                    </div>
                  )}
                  {emp.idCardUrl && (
                    <span
                      title="ID Document on file"
                      className="absolute -bottom-1 -right-1 bg-emerald-600 text-white p-1 rounded-full border-2 border-white shadow-xs"
                    >
                      <ShieldCheck size={10} />
                    </span>
                  )}
                </div>

                {/* Details */}
                <div className="min-w-0">
                  <div className="flex items-center gap-2 flex-wrap">
                    <button
                      onClick={() => openProfile(emp)}
                      className="font-bold text-base text-foreground hover:text-primary transition text-left cursor-pointer"
                    >
                      {emp.firstName} {emp.lastName}
                    </button>
                    <span className={`px-2.5 py-0.5 rounded-full text-xs font-bold ${
                      emp.status === 'PRESENT' ? 'bg-green-100 text-green-800 border border-green-200' :
                      emp.status === 'ABSENT' ? 'bg-red-100 text-red-800 border border-red-200' : 'bg-yellow-100 text-yellow-800 border border-yellow-200'
                    }`}>
                      {emp.status}
                    </span>
                    {emp.idNumber && (
                      <span className="text-xs bg-muted px-2 py-0.5 rounded-md font-mono text-gray-600 border">
                        ID: {emp.idNumber}
                      </span>
                    )}
                  </div>

                  <div className="text-xs text-gray-500 mt-1 flex items-center gap-3 flex-wrap">
                    <span className="font-semibold text-primary">{emp.role}</span>
                    {emp.phone && (
                      <span className="flex items-center gap-1 text-gray-600">
                        <Phone size={12} className="text-gray-400" /> {emp.phone}
                      </span>
                    )}
                    {emp.nextOfKinName && (
                      <span className="flex items-center gap-1 text-gray-600" title={`Next of Kin: ${emp.nextOfKinName} (${emp.nextOfKinRelationship || 'Kin'})`}>
                        <HeartHandshake size={12} className="text-rose-500" /> Kin: {emp.nextOfKinName}
                      </span>
                    )}
                  </div>

                  <div className="flex items-center gap-3 mt-2 flex-wrap text-xs">
                    <span className="font-mono font-semibold text-gray-800">
                      Salary: {settings.currency} {(emp.salary || 0).toLocaleString()}
                    </span>
                    {(emp.advancePay || 0) > 0 ? (
                      <button
                        onClick={() => openHistoryModal(emp, 'advances')}
                        className="inline-flex items-center gap-1 px-2.5 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 border border-amber-300 rounded-full font-bold transition cursor-pointer"
                        title="Click to view full Advance Pay history"
                      >
                        <Banknote size={12} /> Advance: {settings.currency} {emp.advancePay?.toLocaleString()}
                        <History size={11} className="ml-0.5 opacity-70" />
                      </button>
                    ) : (
                      <button
                        onClick={() => openHistoryModal(emp, 'advances')}
                        className="text-gray-400 hover:text-gray-600 transition underline cursor-pointer"
                        title="Click to view Advance history"
                      >
                        No active advance
                      </button>
                    )}
                  </div>
                </div>
              </div>

              {/* Action Buttons */}
              <div className="flex items-center gap-2 flex-wrap border-t md:border-t-0 pt-3 md:pt-0">
                <button
                  onClick={() => openProfile(emp)}
                  className="flex items-center gap-1 text-xs bg-muted hover:bg-muted/80 text-foreground px-3 py-1.5 rounded-xl font-semibold transition border shadow-xs cursor-pointer"
                  title="View Full Profile"
                >
                  <Eye size={14} className="text-primary" /> Profile
                </button>
                <button
                  onClick={() => openHistoryModal(emp, 'advances')}
                  className="flex items-center gap-1 text-xs bg-amber-50 hover:bg-amber-100 text-amber-900 border border-amber-200 px-3 py-1.5 rounded-xl font-semibold transition shadow-xs cursor-pointer"
                  title="View Full Advance & Salary History"
                >
                  <History size={14} className="text-amber-700" /> History
                </button>
                <button
                  onClick={() => navigate(`/employees/${emp.id}/payslip`)}
                  className="flex items-center gap-1 text-xs bg-blue-50 hover:bg-blue-100 text-blue-900 border border-blue-200 px-3 py-1.5 rounded-xl font-semibold transition shadow-xs cursor-pointer"
                  title="View Monthly Payslip document"
                >
                  <FileText size={14} className="text-blue-700" /> Payslip
                </button>
                <button
                  onClick={() => openSalaryModal(emp)}
                  className="flex items-center gap-1 text-xs bg-green-600 text-white hover:bg-green-700 px-3 py-1.5 rounded-xl font-semibold transition shadow-sm cursor-pointer"
                  title="Pay Monthly Salary"
                >
                  <Banknote size={14} /> Pay Salary
                </button>
                <button
                  onClick={() => setSelectedEmpForAdvance(emp)}
                  className="flex items-center gap-1 text-xs bg-amber-500 text-white hover:bg-amber-600 px-3 py-1.5 rounded-xl font-semibold transition shadow-sm"
                  title="Record Advance Pay"
                >
                  <PlusCircle size={14} /> Pay Advance
                </button>
                {(emp.advancePay || 0) > 0 && (
                  <button
                    onClick={() => handleClearAdvance(emp)}
                    className="flex items-center gap-1 text-xs bg-gray-100 text-gray-700 border hover:bg-gray-200 px-2.5 py-1.5 rounded-xl font-medium transition"
                    title="Clear Advance Balance"
                  >
                    <RotateCcw size={13} /> Clear
                  </button>
                )}
                <button
                  onClick={() => handleToggleStatus(emp.id, emp.status)}
                  className="text-xs bg-gray-100 border hover:bg-gray-200 px-2.5 py-1.5 rounded-xl font-medium transition"
                  title="Cycle attendance status"
                >
                  Toggle
                </button>
                <button
                  onClick={() => openEditModal(emp)}
                  className="text-xs text-blue-600 hover:bg-blue-50 p-2 rounded-xl border border-transparent hover:border-blue-200 transition"
                  title="Edit Employee"
                >
                  <Edit size={15} />
                </button>
                <button
                  onClick={() => handleDelete(emp)}
                  className="text-xs text-red-600 hover:bg-red-50 p-2 rounded-xl border border-transparent hover:border-red-200 transition"
                  title="Delete Employee"
                >
                  <Trash2 size={15} />
                </button>
              </div>
            </div>
          ))
        )}
      </div>

      {/* Add / Edit Employee Modal */}
      {showAddModal && (
        <div
          className="fixed inset-0 bg-black/60 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50"
          onClick={() => setShowAddModal(false)}
        >
          <div
            className="bg-card w-full max-w-2xl rounded-2xl shadow-2xl border overflow-hidden max-h-[90vh] flex flex-col"
            onClick={e => e.stopPropagation()}
          >
            {/* Modal Header */}
            <div className="px-6 py-4 bg-muted/40 border-b flex items-center justify-between">
              <div>
                <h2 className="text-xl font-bold text-foreground">
                  {editingEmpId ? 'Edit Employee Record' : 'Register New Employee'}
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Complete staff profile with photos, identification, and emergency particulars.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAddModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-muted transition"
              >
                <X size={20} />
              </button>
            </div>

            {/* Form Tabs */}
            <div className="flex border-b bg-muted/20 px-6">
              <button
                type="button"
                onClick={() => setActiveFormTab('basic')}
                className={`py-3 px-4 font-semibold text-xs border-b-2 transition flex items-center gap-1.5 ${
                  activeFormTab === 'basic'
                    ? 'border-primary text-primary'
                    : 'border-transparent text-gray-500 hover:text-gray-900'
                }`}
              >
                <Users size={16} /> 1. Employment &amp; Contact
              </button>
              <button
                type="button"
                onClick={() => setActiveFormTab('identity')}
                className={`py-3 px-4 font-semibold text-xs border-b-2 transition flex items-center gap-1.5 ${
                  activeFormTab === 'identity'
                    ? 'border-primary text-primary'
                    : 'border-transparent text-gray-500 hover:text-gray-900'
                }`}
              >
                <Camera size={16} /> 2. Photos &amp; ID Document
              </button>
              <button
                type="button"
                onClick={() => setActiveFormTab('kin')}
                className={`py-3 px-4 font-semibold text-xs border-b-2 transition flex items-center gap-1.5 ${
                  activeFormTab === 'kin'
                    ? 'border-primary text-primary'
                    : 'border-transparent text-gray-500 hover:text-gray-900'
                }`}
              >
                <HeartHandshake size={16} /> 3. Next of Kin &amp; Address
              </button>
            </div>

            {/* Modal Body / Form */}
            <form onSubmit={handleSaveEmployee} className="flex-1 overflow-y-auto p-6 space-y-4">
              {/* TAB 1: Basic & Employment */}
              {activeFormTab === 'basic' && (
                <div className="space-y-4 animate-in fade-in duration-200">
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">First Name *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. John"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newFirstName}
                        onChange={e => setNewFirstName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Last Name *</label>
                      <input
                        type="text"
                        required
                        placeholder="e.g. Banda"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newLastName}
                        onChange={e => setNewLastName(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Phone Number *</label>
                      <input
                        type="tel"
                        placeholder="e.g. +265 999 123 456"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newPhone}
                        onChange={e => setNewPhone(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Email Address <span className="text-gray-400 font-normal">(Optional)</span></label>
                      <input
                        type="email"
                        placeholder="e.g. john@storesight.mw"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newEmail}
                        onChange={e => setNewEmail(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Job Role / Designation</label>
                      <select
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newRole}
                        onChange={e => setNewRole(e.target.value)}
                      >
                        <option value="Cashier">Cashier</option>
                        <option value="Sales Representative">Sales Representative</option>
                        <option value="Technician">Technician</option>
                        <option value="Print Shop Operator">Print Shop Operator</option>
                        <option value="Store Manager">Store Manager</option>
                        <option value="Inventory Officer">Inventory Officer</option>
                        <option value="Security Guard">Security Guard</option>
                        <option value="Accountant">Accountant</option>
                      </select>
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">
                        Monthly Salary ({settings.currency})
                      </label>
                      <input
                        type="number"
                        placeholder="e.g. 150000"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none font-mono text-sm bg-background"
                        value={newSalary}
                        onChange={e => setNewSalary(e.target.value)}
                      />
                    </div>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Date of Joining</label>
                      <input
                        type="date"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newDateJoined}
                        onChange={e => setNewDateJoined(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Date of Birth</label>
                      <input
                        type="date"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newDateOfBirth}
                        onChange={e => setNewDateOfBirth(e.target.value)}
                      />
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 2: Photo & Identification */}
              {activeFormTab === 'identity' && (
                <div className="space-y-5 animate-in fade-in duration-200">
                  {/* National ID / Passport Number */}
                  <div>
                    <label className="block text-xs font-semibold mb-1 text-gray-700">
                      National ID / Passport / Voter ID Number
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. MW-NIN-99482710 or Passport No."
                      className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none font-mono text-sm bg-background uppercase"
                      value={newIdNumber}
                      onChange={e => setNewIdNumber(e.target.value)}
                    />
                  </div>

                  {/* Photo & ID Card Grid */}
                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-5">
                    {/* Employee Portrait Photo */}
                    <div className="border rounded-2xl p-4 bg-muted/20 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                            <Users size={14} className="text-primary" /> Employee Portrait
                          </span>
                          {photoPreview && (
                            <button
                              type="button"
                              onClick={() => setPhotoPreview('')}
                              className="text-xs text-red-500 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>

                        <div className="w-full h-40 bg-background border-2 border-dashed border-gray-300 rounded-xl overflow-hidden flex items-center justify-center mb-3 relative">
                          {photoPreview ? (
                            <MediaImage
                              src={photoPreview}
                              alt="Portrait Preview"
                              className="w-full h-full object-cover"
                            />
                          ) : (
                            <div className="text-center p-3 text-gray-400">
                              <ImageIcon size={32} className="mx-auto mb-1 opacity-50" />
                              <span className="text-xs">No photo selected</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenLiveCamera('photo')}
                          className="flex items-center justify-center gap-1.5 py-2 px-3 bg-blue-600 hover:bg-blue-700 text-white rounded-xl text-xs font-semibold shadow-sm transition"
                        >
                          <Camera size={15} /> Take Live Pic
                        </button>
                        <button
                          type="button"
                          onClick={() => photoFileInputRef.current?.click()}
                          className="flex items-center justify-center gap-1.5 py-2 px-3 bg-card border hover:bg-muted text-foreground rounded-xl text-xs font-semibold transition"
                        >
                          <Upload size={15} /> Upload File
                        </button>
                      </div>
                    </div>

                    {/* Employee ID Card Document */}
                    <div className="border rounded-2xl p-4 bg-muted/20 flex flex-col justify-between">
                      <div>
                        <div className="flex items-center justify-between mb-2">
                          <span className="text-xs font-bold text-gray-800 flex items-center gap-1.5">
                            <ShieldCheck size={14} className="text-emerald-600" /> ID Card / Document Scan
                          </span>
                          {idCardPreview && (
                            <button
                              type="button"
                              onClick={() => setIdCardPreview('')}
                              className="text-xs text-red-500 hover:underline"
                            >
                              Remove
                            </button>
                          )}
                        </div>

                        <div className="w-full h-40 bg-background border-2 border-dashed border-gray-300 rounded-xl overflow-hidden flex items-center justify-center mb-3 relative">
                          {idCardPreview ? (
                            <MediaImage
                              src={idCardPreview}
                              alt="ID Document Preview"
                              className="w-full h-full object-contain bg-black/5"
                            />
                          ) : (
                            <div className="text-center p-3 text-gray-400">
                              <FileText size={32} className="mx-auto mb-1 opacity-50" />
                              <span className="text-xs">No ID card scan selected</span>
                            </div>
                          )}
                        </div>
                      </div>

                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleOpenLiveCamera('idCard')}
                          className="flex items-center justify-center gap-1.5 py-2 px-3 bg-emerald-600 hover:bg-emerald-700 text-white rounded-xl text-xs font-semibold shadow-sm transition"
                        >
                          <Camera size={15} /> Take ID Pic
                        </button>
                        <button
                          type="button"
                          onClick={() => idCardFileInputRef.current?.click()}
                          className="flex items-center justify-center gap-1.5 py-2 px-3 bg-card border hover:bg-muted text-foreground rounded-xl text-xs font-semibold transition"
                        >
                          <Upload size={15} /> Upload File
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              )}

              {/* TAB 3: Next of Kin & Address */}
              {activeFormTab === 'kin' && (
                <div className="space-y-4 animate-in fade-in duration-200">
                  <div className="p-3 bg-rose-50 border border-rose-200 rounded-xl text-xs text-rose-900 flex items-start gap-2">
                    <HeartHandshake size={18} className="text-rose-600 flex-shrink-0 mt-0.5" />
                    <span>
                      <strong>Next of Kin / Emergency Contact:</strong> In case of workplace emergencies, illness, or critical notices, this contact will be notified immediately.
                    </span>
                  </div>

                  <div className="grid grid-cols-1 sm:grid-cols-2 gap-4">
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Next of Kin Full Name</label>
                      <input
                        type="text"
                        placeholder="e.g. Mary Banda"
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newNextOfKinName}
                        onChange={e => setNewNextOfKinName(e.target.value)}
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold mb-1 text-gray-700">Relationship</label>
                      <select
                        className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                        value={newNextOfKinRelationship}
                        onChange={e => setNewNextOfKinRelationship(e.target.value)}
                      >
                        <option value="Spouse">Spouse (Husband / Wife)</option>
                        <option value="Parent">Parent (Father / Mother)</option>
                        <option value="Sibling">Sibling (Brother / Sister)</option>
                        <option value="Child">Son / Daughter</option>
                        <option value="Guardian">Legal Guardian</option>
                        <option value="Relative">Relative / Cousin</option>
                        <option value="Friend">Friend / Colleague</option>
                      </select>
                    </div>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1 text-gray-700">Next of Kin Phone Number</label>
                    <input
                      type="tel"
                      placeholder="e.g. +265 888 765 432"
                      className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                      value={newNextOfKinPhone}
                      onChange={e => setNewNextOfKinPhone(e.target.value)}
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold mb-1 text-gray-700">
                      Next of Kin Address / Special Notes <span className="text-gray-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Area 25, Sector 4, Lilongwe"
                      className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                      value={newNextOfKinAddress}
                      onChange={e => setNewNextOfKinAddress(e.target.value)}
                    />
                  </div>

                  <div className="pt-2 border-t">
                    <label className="block text-xs font-semibold mb-1 text-gray-700">
                      Employee Residential Address <span className="text-gray-400 font-normal">(Optional)</span>
                    </label>
                    <input
                      type="text"
                      placeholder="e.g. Plot 12, Area 47 Sector 3, Lilongwe"
                      className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-primary outline-none text-sm bg-background"
                      value={newAddress}
                      onChange={e => setNewAddress(e.target.value)}
                    />
                  </div>
                </div>
              )}

              {/* Modal Footer Controls */}
              <div className="flex items-center justify-between pt-4 border-t mt-4">
                <div>
                  {activeFormTab !== 'basic' && (
                    <button
                      type="button"
                      onClick={() => setActiveFormTab(activeFormTab === 'kin' ? 'identity' : 'basic')}
                      className="px-4 py-2 border rounded-xl text-xs font-semibold text-gray-700 hover:bg-muted transition"
                    >
                      ← Back
                    </button>
                  )}
                </div>

                <div className="flex items-center gap-2">
                  {activeFormTab !== 'kin' ? (
                    <button
                      type="button"
                      onClick={() => setActiveFormTab(activeFormTab === 'basic' ? 'identity' : 'kin')}
                      className="px-5 py-2 bg-primary text-white rounded-xl text-xs font-semibold hover:bg-blue-700 transition"
                    >
                      Next Step →
                    </button>
                  ) : null}

                  <button
                    type="button"
                    onClick={() => setShowAddModal(false)}
                    className="px-4 py-2 border rounded-xl text-xs font-semibold text-gray-700 hover:bg-muted transition"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="px-5 py-2 bg-emerald-600 text-white rounded-xl text-xs font-semibold hover:bg-emerald-700 shadow-md transition disabled:opacity-50 flex items-center gap-1.5"
                  >
                    {isSubmitting ? (
                      <>Saving...</>
                    ) : editingEmpId ? (
                      <>Save Changes</>
                    ) : (
                      <>Register Employee</>
                    )}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}





      {/* Live Camera Capture Modal */}
      <CameraCaptureModal
        isOpen={cameraModalConfig.isOpen}
        title={cameraModalConfig.title}
        captureMode={cameraModalConfig.mode}
        onClose={() => setCameraModalConfig(c => ({ ...c, isOpen: false }))}
        onCapture={handleCameraCapture}
      />

      {/* Record Advance Pay Modal */}
      {selectedEmpForAdvance && (
        <div className="fixed inset-0 bg-black/40 flex items-center justify-center p-4 z-50" onClick={() => setSelectedEmpForAdvance(null)}>
          <div className="bg-card w-full max-w-md rounded-2xl shadow-lg border p-6" onClick={e => e.stopPropagation()}>
            <div className="flex items-center gap-2 mb-2 text-amber-800">
              <Banknote size={24} />
              <h2 className="text-xl font-bold text-foreground">Record Salary Advance</h2>
            </div>
            <p className="text-xs text-gray-500 mb-4">
              Recording advance pay for <strong className="text-gray-800">{selectedEmpForAdvance.firstName} {selectedEmpForAdvance.lastName}</strong>. Monthly salary: {settings.currency} {(selectedEmpForAdvance.salary || 0).toLocaleString()} &bull; Current advance balance: <strong className="text-amber-800">{settings.currency} {(selectedEmpForAdvance.advancePay || 0).toLocaleString()}</strong>.
            </p>

            <form onSubmit={handleRecordAdvance} className="space-y-4">
              <div>
                <label className="block text-xs font-semibold mb-1 text-gray-700">Advance Amount ({settings.currency}) *</label>
                <input
                  type="number"
                  required
                  min="1"
                  placeholder="Enter amount paid"
                  className="w-full p-2.5 border rounded-xl focus:ring-2 focus:ring-amber-500 outline-none font-mono text-base bg-white"
                  value={advanceAmount}
                  onChange={e => setAdvanceAmount(e.target.value)}
                  autoFocus
                />
              </div>

              <div>
                <label className="block text-xs font-semibold mb-1 text-gray-700">Reason / Notes <span className="font-normal text-gray-500">(Optional)</span></label>
                <input
                  type="text"
                  placeholder="e.g. Emergency medical advance"
                  className="w-full p-2.5 border rounded-xl text-sm bg-white"
                  value={advanceNotes}
                  onChange={e => setAdvanceNotes(e.target.value)}
                />
              </div>

              <div className="p-3 bg-amber-50 border border-amber-200 rounded-xl text-xs text-amber-900 leading-relaxed">
                💡 <strong>Note:</strong> Saving this will update the employee's advance balance and automatically record a <strong>Cash Expense</strong> under <em>Salary / Advance Pay</em> for accounting.
              </div>

              <div className="flex justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setSelectedEmpForAdvance(null)}
                  className="px-4 py-2 border rounded-xl text-gray-700 hover:bg-gray-100 text-xs font-semibold"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmittingAdvance}
                  className="px-4 py-2 bg-amber-700 text-white rounded-xl hover:bg-amber-800 font-semibold text-xs shadow-sm transition disabled:opacity-50"
                >
                  {isSubmittingAdvance ? 'Saving...' : 'Record Advance Pay'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Record Salary Modal */}
      {selectedEmpForSalary && (() => {
        const monthFormatted = (() => {
          if (!salaryMonth) return '';
          const parts = salaryMonth.split('-');
          if (parts.length === 2) {
            const d = new Date(Number(parts[0]), Number(parts[1]) - 1, 1);
            if (!isNaN(d.getTime())) {
              return d.toLocaleDateString('en-GB', { month: 'long', year: 'numeric' });
            }
          }
          return salaryMonth;
        })();

        const duplicateSalary = (selectedEmpForSalary.salaryHistory || []).find(r => {
          if (r.salaryMonth && r.salaryMonth === salaryMonth) return true;
          if (r.date) {
            const d = new Date(r.date);
            const inferred = d.getDate() <= 15
              ? `${new Date(d.getFullYear(), d.getMonth() - 1, 1).getFullYear()}-${String(new Date(d.getFullYear(), d.getMonth() - 1, 1).getMonth() + 1).padStart(2, '0')}`
              : `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
            return inferred === salaryMonth;
          }
          return false;
        });

        const grossVal = Number(salaryGross) || selectedEmpForSalary.salary;
        const advDeductVal = Number(salaryAdvanceDeduction) || 0;
        const netCalculated = Math.max(0, grossVal - advDeductVal);
        const outstandingAdv = Math.max(0, selectedEmpForSalary.advancePay || 0);

        return (
          <div className="fixed inset-0 bg-black/50 backdrop-blur-xs flex items-center justify-center p-3 sm:p-4 z-50" onClick={() => setSelectedEmpForSalary(null)}>
            <div className="bg-card w-full max-w-lg rounded-2xl shadow-xl border p-5 sm:p-6 max-h-[92vh] overflow-y-auto" onClick={e => e.stopPropagation()}>
              <div className="flex items-center justify-between pb-3 border-b mb-4">
                <div className="flex items-center gap-2.5 text-green-700">
                  <span className="p-2 bg-green-50 rounded-xl border border-green-200">
                    <Banknote size={22} />
                  </span>
                  <div>
                    <h2 className="text-lg sm:text-xl font-bold text-foreground">Record Salary Payment</h2>
                    <p className="text-xs text-gray-500">
                      Settling payroll for <strong className="text-gray-900">{selectedEmpForSalary.firstName} {selectedEmpForSalary.lastName}</strong>
                    </p>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setSelectedEmpForSalary(null)}
                  className="p-1 rounded-lg text-gray-400 hover:text-gray-700 hover:bg-muted"
                >
                  <X size={20} />
                </button>
              </div>

              <form onSubmit={handleRecordSalary} className="space-y-4">
                {/* Salary Period / Month Selection */}
                <div>
                  <label className="block text-xs font-bold mb-1.5 text-gray-800 flex items-center justify-between">
                    <span className="flex items-center gap-1.5">
                      <Calendar size={14} className="text-primary" /> Salary Month / Period
                    </span>
                    {monthFormatted && (
                      <span className="text-xs font-extrabold text-blue-700 bg-blue-50 px-2 py-0.5 rounded-md border border-blue-200">
                        For: {monthFormatted}
                      </span>
                    )}
                  </label>
                  <input
                    type="month"
                    required
                    value={salaryMonth}
                    onChange={e => setSalaryMonth(e.target.value)}
                    className="w-full p-2.5 border rounded-xl font-medium text-sm bg-background focus:ring-2 focus:ring-primary outline-none"
                  />
                  <p className="text-[11px] text-gray-500 mt-1">
                    Select the exact payroll month this salary payment belongs to (e.g. September salary recorded in October).
                  </p>
                </div>

                {/* Duplicate Salary Warning */}
                {duplicateSalary && (
                  <div className="p-3.5 bg-red-50 border-2 border-red-300 rounded-xl text-xs text-red-900 flex items-start gap-2.5 animate-in fade-in">
                    <AlertCircle size={18} className="text-red-600 shrink-0 mt-0.5" />
                    <div>
                      <strong className="block font-bold text-red-950 text-sm">
                        Salary Already Paid for {monthFormatted}
                      </strong>
                      <p className="mt-0.5 leading-relaxed text-red-800">
                        {selectedEmpForSalary.firstName}&apos;s salary for <strong>{monthFormatted}</strong> was already settled on <strong>{duplicateSalary.date}</strong> ({settings.currency} {duplicateSalary.netPaid.toLocaleString()}).
                      </p>
                      <p className="mt-1 font-bold text-red-700">
                        ⛔ An employee cannot be paid twice for the same month. Please change the salary month above.
                      </p>
                    </div>
                  </div>
                )}

                {/* Transparent Math Breakdown */}
                <div className="bg-muted/30 border rounded-xl p-3.5 space-y-3">
                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                        Gross Salary ({settings.currency})
                      </label>
                      <input
                        type="number"
                        min="0"
                        step="any"
                        value={salaryGross}
                        onChange={e => setSalaryGross(e.target.value)}
                        className="w-full p-2 border rounded-lg text-sm font-mono font-bold bg-white"
                        placeholder="Gross Amount"
                        required
                      />
                    </div>

                    <div>
                      <label className="block text-[11px] font-semibold text-amber-800 mb-1">
                        Deduct Advance ({settings.currency})
                      </label>
                      <input
                        type="number"
                        min="0"
                        max={outstandingAdv}
                        step="any"
                        value={salaryAdvanceDeduction}
                        onChange={e => setSalaryAdvanceDeduction(e.target.value)}
                        className="w-full p-2 border border-amber-300 rounded-lg text-sm font-mono font-bold text-amber-900 bg-amber-50/50"
                        placeholder="0"
                      />
                    </div>
                  </div>

                  {outstandingAdv > 0 && (
                    <div className="flex items-center justify-between text-xs pt-1 border-t border-dashed">
                      <span className="text-amber-800">
                        Current Outstanding Advance: <strong>{settings.currency} {outstandingAdv.toLocaleString()}</strong>
                      </span>
                      <div className="flex gap-1.5">
                        <button
                          type="button"
                          onClick={() => setSalaryAdvanceDeduction(String(Math.min(grossVal, outstandingAdv)))}
                          className="px-2 py-0.5 bg-amber-100 hover:bg-amber-200 text-amber-900 rounded font-semibold text-[11px]"
                        >
                          Deduct All
                        </button>
                        <button
                          type="button"
                          onClick={() => setSalaryAdvanceDeduction('0')}
                          className="px-2 py-0.5 bg-gray-100 hover:bg-gray-200 text-gray-700 rounded font-semibold text-[11px]"
                        >
                          Deduct 0
                        </button>
                      </div>
                    </div>
                  )}

                  {/* Remaining Net Salary Display */}
                  <div className="flex justify-between items-center font-bold pt-2.5 border-t border-gray-200">
                    <span className="text-gray-800 text-sm">
                      Net Payout to Employee:
                    </span>
                    <span className="text-lg font-mono font-black text-emerald-700">
                      {settings.currency} {netCalculated.toLocaleString()}
                    </span>
                  </div>
                </div>

                {/* Payment Method */}
                <div>
                  <label className="block text-xs font-semibold mb-1 text-gray-700">Payment Method</label>
                  <select
                    value={salaryPaymentMethod}
                    onChange={e => setSalaryPaymentMethod(e.target.value)}
                    className="w-full p-2.5 border rounded-xl text-sm bg-background font-medium"
                  >
                    <option value="CASH">Cash</option>
                    <option value="BANK_TRANSFER">Bank Transfer</option>
                    <option value="AIRTEL_MONEY">Airtel Money</option>
                    <option value="TNM_MPAMBA">TNM Mpamba</option>
                  </select>
                </div>

                {/* Reason / Notes */}
                <div>
                  <label className="block text-xs font-semibold mb-1 text-gray-700">
                    Payment Notes <span className="font-normal text-gray-500">(Optional)</span>
                  </label>
                  <input
                    type="text"
                    placeholder={`e.g. ${monthFormatted || 'Monthly'} salary payment`}
                    className="w-full p-2.5 border rounded-xl text-sm bg-white"
                    value={salaryNotes}
                    onChange={e => setSalaryNotes(e.target.value)}
                  />
                </div>

                <div className="p-3 bg-blue-50 border border-blue-200 rounded-xl text-xs text-blue-900 leading-relaxed">
                  💡 <strong>Accurate Accounting:</strong> Net Payout = Total Earned ({settings.currency} {grossVal.toLocaleString()}) minus Advance Deducted ({settings.currency} {advDeductVal.toLocaleString()}) = <strong>{settings.currency} {netCalculated.toLocaleString()}</strong>. Logged to expenses automatically.
                </div>

                <div className="flex justify-end gap-2 pt-2">
                  <button
                    type="button"
                    onClick={() => setSelectedEmpForSalary(null)}
                    className="px-4 py-2 border rounded-xl text-gray-700 hover:bg-gray-100 text-xs font-semibold cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmittingSalary || !!duplicateSalary || netCalculated < 0}
                    className="px-5 py-2.5 bg-green-600 text-white rounded-xl hover:bg-green-700 font-bold text-xs sm:text-sm shadow-sm transition disabled:opacity-50 cursor-pointer disabled:cursor-not-allowed"
                  >
                    {isSubmittingSalary ? 'Recording...' : duplicateSalary ? 'Already Paid for This Month' : `Record ${monthFormatted || 'Salary'} Payment`}
                  </button>
                </div>
              </form>
            </div>
          </div>
        );
      })()}
    </div>
  );
}
