// Windows Hello through UserConsentVerifier. The interop factory takes the owner HWND: without one
// a desktop app's prompt can open behind its own window.

#include "user-consent.h"

#include <windows.h>

#include <UserConsentVerifierInterop.h>
#include <roapi.h>
#include <windows.security.credentials.ui.h>
#include <wrl/client.h>
#include <wrl/event.h>
#include <wrl/wrappers/corewrappers.h>

#include <cstdio>
#include <cstring>
#include <string>

namespace {

namespace ui = ABI::Windows::Security::Credentials::UI;
using ABI::Windows::Foundation::IAsyncOperation;
using ABI::Windows::Foundation::IAsyncOperationCompletedHandler;
using Microsoft::WRL::Callback;
using Microsoft::WRL::ClassicCom;
using Microsoft::WRL::ComPtr;
using Microsoft::WRL::FtmBase;
using Microsoft::WRL::Implements;
using Microsoft::WRL::RuntimeClassFlags;
using Microsoft::WRL::Wrappers::HStringReference;

std::string FailureMessage(const char* call, HRESULT hr) {
  char code[16];
  std::snprintf(code, sizeof(code), "0x%08lX", static_cast<unsigned long>(hr));
  return std::string(call) + " failed with HRESULT " + code;
}

Napi::Value Reject(Napi::Promise::Deferred deferred, const char* call, HRESULT hr) {
  deferred.Reject(Napi::Error::New(deferred.Env(), FailureMessage(call, hr)).Value());
  return deferred.Promise();
}

template <typename Factory>
HRESULT VerifierFactory(Factory** factory) {
  return RoGetActivationFactory(
      HStringReference(RuntimeClass_Windows_Security_Credentials_UI_UserConsentVerifier).Get(),
      IID_PPV_ARGS(factory));
}

// Settles `deferred` with the enum value. Completion arrives on any thread, hence the
// ThreadSafeFunction and the agile (FtmBase) handler.
template <typename Enum>
Napi::Value SettleOnCompletion(Napi::Promise::Deferred deferred, const char* call,
                               IAsyncOperation<Enum>* operation) {
  auto env = deferred.Env();
  auto settle = Napi::ThreadSafeFunction::New(
      env, Napi::Function::New(env, [](const Napi::CallbackInfo&) {}), "topoUserConsent", 0, 1);
  auto handler =
      Callback<Implements<RuntimeClassFlags<ClassicCom>, IAsyncOperationCompletedHandler<Enum>,
                          FtmBase>>(
          [deferred, call, settle](IAsyncOperation<Enum>* completed, AsyncStatus status) mutable {
            Enum value{};
            HRESULT hr = status == AsyncStatus::Completed ? completed->GetResults(&value) : E_ABORT;
            settle.NonBlockingCall([deferred, call, hr, value](Napi::Env, Napi::Function) {
              if (FAILED(hr)) {
                Reject(deferred, call, hr);
              } else {
                deferred.Resolve(Napi::Number::New(deferred.Env(), static_cast<double>(value)));
              }
            });
            settle.Release();
            return S_OK;
          });
  HRESULT hr = handler ? operation->put_Completed(handler.Get()) : E_OUTOFMEMORY;
  if (FAILED(hr)) {
    settle.Release();
    return Reject(deferred, call, hr);
  }
  return deferred.Promise();
}

}  // namespace

// userConsentAvailabilityAsync() -> Promise<UserConsentVerifierAvailability>; never prompts.
Napi::Value UserConsentAvailabilityAsync(const Napi::CallbackInfo& info) {
  auto deferred = Napi::Promise::Deferred::New(info.Env());
  ComPtr<ui::IUserConsentVerifierStatics> verifier;
  HRESULT hr = VerifierFactory(verifier.GetAddressOf());
  ComPtr<IAsyncOperation<ui::UserConsentVerifierAvailability>> operation;
  if (SUCCEEDED(hr)) {
    hr = verifier->CheckAvailabilityAsync(&operation);
  }
  if (FAILED(hr)) {
    return Reject(deferred, "CheckAvailabilityAsync", hr);
  }
  return SettleOnCompletion(deferred, "CheckAvailabilityAsync", operation.Get());
}

// requestUserConsentAsync(windowHandle, message) -> Promise<UserConsentVerificationResult>
Napi::Value RequestUserConsentAsync(const Napi::CallbackInfo& info) {
  auto env = info.Env();
  if (info.Length() < 2 || !info[0].IsBuffer() || !info[1].IsString() ||
      info[0].As<Napi::Buffer<unsigned char>>().Length() != sizeof(HWND)) {
    Napi::TypeError::New(env, "requestUserConsentAsync(windowHandle, message) expected")
        .ThrowAsJavaScriptException();
    return env.Undefined();
  }
  HWND window = nullptr;
  std::memcpy(&window, info[0].As<Napi::Buffer<unsigned char>>().Data(), sizeof(window));
  const std::u16string message = info[1].As<Napi::String>().Utf16Value();

  auto deferred = Napi::Promise::Deferred::New(env);
  if (!IsWindow(window)) {
    return Reject(deferred, "RequestVerificationForWindowAsync",
                  HRESULT_FROM_WIN32(ERROR_INVALID_WINDOW_HANDLE));
  }
  ComPtr<IUserConsentVerifierInterop> verifier;
  HRESULT hr = VerifierFactory(verifier.GetAddressOf());
  ComPtr<IAsyncOperation<ui::UserConsentVerificationResult>> operation;
  if (SUCCEEDED(hr)) {
    hr = verifier->RequestVerificationForWindowAsync(
        window,
        HStringReference(reinterpret_cast<const wchar_t*>(message.c_str()),
                         static_cast<unsigned int>(message.size()))
            .Get(),
        IID_PPV_ARGS(&operation));
  }
  if (FAILED(hr)) {
    return Reject(deferred, "RequestVerificationForWindowAsync", hr);
  }
  return SettleOnCompletion(deferred, "RequestVerificationForWindowAsync", operation.Get());
}
