// Confirms the signed-in user with their Windows password. The credential dialog's buffer goes to
// LSA as is and is wiped here, so the password never reaches JavaScript. LSA, unlike LogonUser,
// takes whatever sign-in the dialog offers (local, Microsoft, domain, Entra) and cached credentials.

#include "windows-password.h"

#include <windows.h>

#define SECURITY_WIN32
#include <lm.h>
#include <ntsecapi.h>
#include <process.h>
#include <security.h>
#include <wincred.h>

#include <cstring>
#include <memory>
#include <string>
#include <vector>

namespace {

constexpr NTSTATUS kStatusAccountRestriction = static_cast<NTSTATUS>(0xC000006EL);

LSA_STRING ToLsaString(const char* text) {
  LSA_STRING value{};
  value.Buffer = const_cast<char*>(text);
  value.Length = static_cast<USHORT>(std::strlen(text));
  value.MaximumLength = static_cast<USHORT>(value.Length + 1);
  return value;
}

// Reads TOKEN_USER into `storage`; null on failure.
PSID TokenUserSid(HANDLE token, std::vector<unsigned char>* storage) {
  DWORD size = 0;
  GetTokenInformation(token, TokenUser, nullptr, 0, &size);
  storage->resize(size);
  if (size == 0 || !GetTokenInformation(token, TokenUser, storage->data(), size, &size)) {
    return nullptr;
  }
  return reinterpret_cast<TOKEN_USER*>(storage->data())->User.Sid;
}

PSID CurrentUserSid(std::vector<unsigned char>* storage) {
  HANDLE token = nullptr;
  if (!OpenProcessToken(GetCurrentProcess(), TOKEN_QUERY, &token)) {
    return nullptr;
  }
  PSID sid = TokenUserSid(token, storage);
  CloseHandle(token);
  return sid;
}

// Whether `account` names the user this process runs as, and that user's password lives only on this
// PC: a Microsoft account linked to a local user has the same SID and domain. Unknown means no.
bool IsCurrentLocalAccount(std::wstring account) {
  wchar_t computer[MAX_COMPUTERNAME_LENGTH + 1];
  DWORD computerSize = ARRAYSIZE(computer);
  if (!GetComputerNameW(computer, &computerSize)) {
    return false;
  }
  // LookupAccountNameW does not resolve the `.\\user` form people type.
  if (account.rfind(L".\\", 0) == 0) {
    account.replace(0, 1, computer);
  }
  std::vector<unsigned char> storage;
  PSID current = CurrentUserSid(&storage);
  unsigned char sid[SECURITY_MAX_SID_SIZE];
  DWORD sidSize = sizeof(sid);
  wchar_t name[UNLEN + 1];
  DWORD nameSize = ARRAYSIZE(name);
  wchar_t domain[256];
  DWORD domainSize = ARRAYSIZE(domain);
  SID_NAME_USE use = SidTypeUnknown;
  if (current == nullptr ||
      !LookupAccountNameW(nullptr, account.c_str(), sid, &sidSize, domain, &domainSize, &use) ||
      !EqualSid(sid, current) || _wcsicmp(domain, computer) != 0) {
    return false;
  }
  domainSize = ARRAYSIZE(domain);
  if (!LookupAccountSidW(nullptr, current, name, &nameSize, domain, &domainSize, &use)) {
    return false;
  }
  USER_INFO_24* identity = nullptr;
  const bool localOnly =
      NetUserGetInfo(nullptr, name, 24, reinterpret_cast<LPBYTE*>(&identity)) == NERR_Success &&
      identity != nullptr && !identity->usri24_internet_identity;
  if (identity != nullptr) {
    NetApiBufferFree(identity);
  }
  return localOnly;
}

// Whether the user submitted an empty password for this local account.
bool IsBlankPasswordForCurrentLocalAccount(void* buffer, ULONG size) {
  wchar_t user[CREDUI_MAX_USERNAME_LENGTH + 1] = {};
  wchar_t domain[CREDUI_MAX_DOMAIN_TARGET_LENGTH + 1] = {};
  wchar_t password[CREDUI_MAX_PASSWORD_LENGTH + 1] = {};
  DWORD userSize = ARRAYSIZE(user);
  DWORD domainSize = ARRAYSIZE(domain);
  DWORD passwordSize = ARRAYSIZE(password);
  const bool blank =
      CredUnPackAuthenticationBufferW(CRED_PACK_PROTECTED_CREDENTIALS, buffer, size, user,
                                      &userSize, domain, &domainSize, password, &passwordSize) &&
      password[0] == L'\0';
  SecureZeroMemory(password, sizeof(password));
  return blank &&
         IsCurrentLocalAccount(domain[0] ? std::wstring(domain) + L"\\" + user : std::wstring(user));
}

// ERROR_SUCCESS only when `buffer` signs in the user this process runs as.
DWORD ValidateCurrentUser(HANDLE lsa, ULONG package, void* buffer, ULONG size) {
  LSA_STRING origin = ToLsaString("Topo");
  TOKEN_SOURCE source{};
  std::memcpy(source.SourceName, "Topo", 4);
  if (!AllocateLocallyUniqueId(&source.SourceIdentifier)) {
    return GetLastError();
  }
  void* profile = nullptr;
  ULONG profileSize = 0;
  LUID logonId{};
  HANDLE token = nullptr;
  QUOTA_LIMITS quotas{};
  NTSTATUS subStatus = 0;
  // Interactive, because network logons skip cached credentials and fail offline.
  const NTSTATUS status =
      LsaLogonUser(lsa, &origin, Interactive, package, buffer, size, nullptr, &source, &profile,
                   &profileSize, &logonId, &token, &quotas, &subStatus);
  if (profile != nullptr) {
    LsaFreeReturnBuffer(profile);
  }
  if (status == kStatusAccountRestriction && IsBlankPasswordForCurrentLocalAccount(buffer, size)) {
    // Windows bars blank passwords from some logons, but only after checking that they match.
    return ERROR_SUCCESS;
  }
  if (status != 0) {
    const DWORD error = LsaNtStatusToWinError(status);
    return error == ERROR_SUCCESS ? ERROR_LOGON_FAILURE : error;
  }
  std::vector<unsigned char> signedInStorage;
  std::vector<unsigned char> currentStorage;
  PSID signedIn = TokenUserSid(token, &signedInStorage);
  PSID current = CurrentUserSid(&currentStorage);
  const bool same = signedIn != nullptr && current != nullptr && EqualSid(signedIn, current);
  CloseHandle(token);
  return same ? ERROR_SUCCESS : ERROR_LOGON_FAILURE;
}

DWORD PromptAndValidate(HWND window, const std::u16string& message, DWORD previousError) {
  HANDLE lsa = nullptr;
  NTSTATUS status = LsaConnectUntrusted(&lsa);
  if (status != 0) {
    return LsaNtStatusToWinError(status);
  }
  ULONG package = 0;
  LSA_STRING negotiate = ToLsaString(NEGOSSP_NAME_A);
  status = LsaLookupAuthenticationPackage(lsa, &negotiate, &package);
  if (status != 0) {
    LsaDeregisterLogonProcess(lsa);
    return LsaNtStatusToWinError(status);
  }
  CREDUI_INFOW dialog{};
  dialog.cbSize = sizeof(dialog);
  dialog.hwndParent = window;
  dialog.pszCaptionText = L"Topo";
  dialog.pszMessageText = reinterpret_cast<LPCWSTR>(message.c_str());
  void* buffer = nullptr;
  ULONG size = 0;
  // No CREDUIWIN_CHECKBOX: Topo never offers to remember the password.
  DWORD error = CredUIPromptForWindowsCredentialsW(&dialog, previousError, &package, nullptr, 0,
                                                   &buffer, &size, nullptr,
                                                   CREDUIWIN_ENUMERATE_CURRENT_USER);
  if (error == ERROR_SUCCESS) {
    error = buffer != nullptr ? ValidateCurrentUser(lsa, package, buffer, size)
                              : ERROR_INVALID_DATA;
  }
  if (buffer != nullptr) {
    SecureZeroMemory(buffer, size);
    CoTaskMemFree(buffer);
  }
  LsaDeregisterLogonProcess(lsa);
  return error;
}

struct PasswordRequest {
  HWND window;
  std::u16string message;
  DWORD previousError;
  Napi::Promise::Deferred deferred;
  Napi::ThreadSafeFunction settle;
};

unsigned __stdcall RunPasswordRequest(void* context) {
  std::unique_ptr<PasswordRequest> request(static_cast<PasswordRequest*>(context));
  const HRESULT com = CoInitializeEx(nullptr, COINIT_APARTMENTTHREADED);
  const DWORD error =
      PromptAndValidate(request->window, request->message, request->previousError);
  if (SUCCEEDED(com)) {
    CoUninitialize();
  }
  const napi_status queued = request->settle.NonBlockingCall(
      [deferred = request->deferred, error](Napi::Env, Napi::Function) {
        deferred.Resolve(Napi::Number::New(deferred.Env(), static_cast<double>(error)));
      });
  // A closing function has already dropped this thread's reference.
  if (queued != napi_closing) {
    request->settle.Release();
  }
  return 0;
}

}  // namespace

// requestWindowsPasswordAsync(windowHandle, message, previousError) -> Promise<Win32 error>
// Own thread: the dialog blocks for as long as the user takes, too long for libuv's small pool.
Napi::Value RequestWindowsPasswordAsync(const Napi::CallbackInfo& info) {
  auto env = info.Env();
  if (info.Length() < 3 || !info[0].IsBuffer() || !info[1].IsString() || !info[2].IsNumber() ||
      info[0].As<Napi::Buffer<unsigned char>>().Length() != sizeof(HWND)) {
    Napi::TypeError::New(
        env, "requestWindowsPasswordAsync(windowHandle, message, previousError) expected")
        .ThrowAsJavaScriptException();
    return env.Undefined();
  }
  HWND window = nullptr;
  std::memcpy(&window, info[0].As<Napi::Buffer<unsigned char>>().Data(), sizeof(window));
  auto deferred = Napi::Promise::Deferred::New(env);
  if (!IsWindow(window)) {
    deferred.Resolve(Napi::Number::New(env, ERROR_INVALID_WINDOW_HANDLE));
    return deferred.Promise();
  }
  auto settle = Napi::ThreadSafeFunction::New(
      env, Napi::Function::New(env, [](const Napi::CallbackInfo&) {}), "topoWindowsPassword", 0, 1);
  auto* request =
      new PasswordRequest{window, info[1].As<Napi::String>().Utf16Value(),
                          info[2].As<Napi::Number>().Uint32Value(), deferred, settle};
  const uintptr_t thread = _beginthreadex(nullptr, 0, RunPasswordRequest, request, 0, nullptr);
  if (thread == 0) {
    delete request;
    settle.Release();
    deferred.Resolve(Napi::Number::New(env, ERROR_NOT_ENOUGH_MEMORY));
    return deferred.Promise();
  }
  CloseHandle(reinterpret_cast<HANDLE>(thread));
  return deferred.Promise();
}

// isCurrentLocalAccount(account) -> boolean
Napi::Value IsCurrentLocalAccountJs(const Napi::CallbackInfo& info) {
  auto env = info.Env();
  if (info.Length() < 1 || !info[0].IsString()) {
    Napi::TypeError::New(env, "isCurrentLocalAccount(account) expected")
        .ThrowAsJavaScriptException();
    return env.Undefined();
  }
  const std::u16string account = info[0].As<Napi::String>().Utf16Value();
  return Napi::Boolean::New(
      env, IsCurrentLocalAccount(std::wstring(account.begin(), account.end())));
}
