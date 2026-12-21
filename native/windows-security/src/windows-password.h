#pragma once

#include <napi.h>

Napi::Value RequestWindowsPasswordAsync(const Napi::CallbackInfo& info);
Napi::Value IsCurrentLocalAccountJs(const Napi::CallbackInfo& info);
