#pragma once

#include <napi.h>

Napi::Value UserConsentAvailabilityAsync(const Napi::CallbackInfo& info);
Napi::Value RequestUserConsentAsync(const Napi::CallbackInfo& info);
