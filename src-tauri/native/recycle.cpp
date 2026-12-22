#define WIN32_LEAN_AND_MEAN
#include <windows.h>
#include <shellapi.h>
#include <shlobj.h>
#include <shobjidl.h>
#include <wrl.h>
#include <string>
#include <cwchar>

using Microsoft::WRL::ComPtr;
using namespace Microsoft::WRL;

// Only a local fixed volume with an explicit, enabled per-user bin qualifies.
// In particular, the existence of a drive letter alone proves nothing.
static bool policyAllows(HKEY root) {
    DWORD value = 0, size = sizeof(value);
    LSTATUS status = RegGetValueW(root, L"Software\\Microsoft\\Windows\\CurrentVersion\\Policies\\Explorer",
        L"NoRecycleFiles", RRF_RT_REG_DWORD, nullptr, &value, &size);
    return status == ERROR_FILE_NOT_FOUND || (status == ERROR_SUCCESS && value == 0);
}

static bool canRecycle(const wchar_t *file, unsigned long long bytes) {
    wchar_t drive[MAX_PATH], volume[MAX_PATH];
    if (!GetVolumePathNameW(file, drive, MAX_PATH) || GetDriveTypeW(drive) != DRIVE_FIXED ||
        !GetVolumeNameForVolumeMountPointW(drive, volume, MAX_PATH)) return false;
    const wchar_t *guid = wcschr(volume, L'{');
    const wchar_t *end = wcschr(volume, L'}');
    if (!guid || !end || end <= guid || !policyAllows(HKEY_CURRENT_USER) || !policyAllows(HKEY_LOCAL_MACHINE)) return false;
    std::wstring key = L"Software\\Microsoft\\Windows\\CurrentVersion\\Explorer\\BitBucket\\Volume\\";
    key.append(guid, end - guid + 1);
    DWORD nuke = 1, capacity = 0, size = sizeof(DWORD);
    if (RegGetValueW(HKEY_CURRENT_USER, key.c_str(), L"NukeOnDelete", RRF_RT_REG_DWORD,
                     nullptr, &nuke, &size) != ERROR_SUCCESS || nuke != 0) return false;
    if (RegGetValueW(HKEY_CURRENT_USER, key.c_str(), L"MaxCapacity", RRF_RT_REG_DWORD,
                     nullptr, &capacity, &size) != ERROR_SUCCESS || bytes >= (static_cast<ULONGLONG>(capacity) << 20)) return false;
    SHQUERYRBINFO info = {};
    info.cbSize = sizeof(info);
    return SUCCEEDED(SHQueryRecycleBinW(drive, &info)) && info.i64Size >= 0 &&
           static_cast<ULONGLONG>(info.i64Size) + bytes < (static_cast<ULONGLONG>(capacity) << 20);
}

class Sink final : public RuntimeClass<RuntimeClassFlags<ClassicCom>, IFileOperationProgressSink> {
public:
    bool started = false, recycled = false;
    HRESULT STDMETHODCALLTYPE PreDeleteItem(DWORD flags, IShellItem *) override {
        if (started || !(flags & TSF_DELETE_RECYCLE_IF_POSSIBLE)) return E_ABORT;
        started = true;
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE PostDeleteItem(DWORD, IShellItem *, HRESULT status, IShellItem *destination) override {
        if (status == S_OK && destination) {
            ComPtr<IShellItem> bin;
            ComPtr<IShellItem> parent;
            int order = 1;
            recycled = SUCCEEDED(SHGetKnownFolderItem(FOLDERID_RecycleBinFolder, KF_FLAG_DEFAULT, nullptr, IID_PPV_ARGS(&bin))) &&
                SUCCEEDED(destination->GetParent(&parent)) &&
                SUCCEEDED(parent->Compare(bin.Get(), SICHINT_CANONICAL, &order)) && order == 0;
        }
        return S_OK;
    }
    HRESULT STDMETHODCALLTYPE StartOperations() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE FinishOperations(HRESULT) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE UpdateProgress(UINT, UINT) override { return S_OK; }
    HRESULT STDMETHODCALLTYPE ResetTimer() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE PauseTimer() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE ResumeTimer() override { return S_OK; }
    HRESULT STDMETHODCALLTYPE PreRenameItem(DWORD, IShellItem *, LPCWSTR) override { return E_ABORT; }
    HRESULT STDMETHODCALLTYPE PostRenameItem(DWORD, IShellItem *, LPCWSTR, HRESULT, IShellItem *) override { return E_ABORT; }
    HRESULT STDMETHODCALLTYPE PreMoveItem(DWORD, IShellItem *, IShellItem *, LPCWSTR) override { return E_ABORT; }
    HRESULT STDMETHODCALLTYPE PostMoveItem(DWORD, IShellItem *, IShellItem *, LPCWSTR, HRESULT, IShellItem *) override { return E_ABORT; }
    HRESULT STDMETHODCALLTYPE PreCopyItem(DWORD, IShellItem *, IShellItem *, LPCWSTR) override { return E_ABORT; }
    HRESULT STDMETHODCALLTYPE PostCopyItem(DWORD, IShellItem *, IShellItem *, LPCWSTR, HRESULT, IShellItem *) override { return E_ABORT; }
    HRESULT STDMETHODCALLTYPE PreNewItem(DWORD, IShellItem *, LPCWSTR) override { return E_ABORT; }
    HRESULT STDMETHODCALLTYPE PostNewItem(DWORD, IShellItem *, LPCWSTR, LPCWSTR, DWORD, HRESULT, IShellItem *) override { return E_ABORT; }
};

static int recycle(const wchar_t *path, unsigned long long bytes) {
    if (wcsncmp(path, L"\\\\?\\", 4) == 0) path += 4;
    if (wcslen(path) >= MAX_PATH || path[1] != L':' || !canRecycle(path, bytes)) return 1;
    ComPtr<IShellItem> item;
    ComPtr<IFileOperation> operation;
    auto sink = Make<Sink>();
    if (!sink || FAILED(SHCreateItemFromParsingName(path, nullptr, IID_PPV_ARGS(&item))) ||
        FAILED(CoCreateInstance(CLSID_FileOperation, nullptr, CLSCTX_INPROC_SERVER, IID_PPV_ARGS(&operation))) ||
        FAILED(operation->SetOperationFlags(FOFX_RECYCLEONDELETE | FOFX_EARLYFAILURE |
            FOF_NOERRORUI | FOF_SILENT | FOF_WANTNUKEWARNING)) ||
        FAILED(operation->DeleteItem(item.Get(), sink.Get()))) return 1;
    BOOL aborted = TRUE;
    HRESULT result = operation->PerformOperations();
    if (FAILED(operation->GetAnyOperationsAborted(&aborted))) return 3;
    if (!sink->started) return 2;
    if (aborted || FAILED(result)) return 3;
    if (sink->recycled) return 0;
    return 3;
}

extern "C" int mpic_recycle(const wchar_t *file, unsigned long long bytes) {
    if (FAILED(CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED))) return 1;
    int result = recycle(file, bytes);
    CoUninitialize();
    return result;
}
