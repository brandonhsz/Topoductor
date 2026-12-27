{
  "targets": [
    {
      "target_name": "topo_windows_security",
      "sources": ["src/addon.cc", "src/connection-owner.cc", "src/drive-connection.cc", "src/isolated-spawn.cc", "src/process-resources.cc", "src/user-consent.cc", "src/windows-password.cc"],
      "libraries": ["advapi32.lib", "credui.lib", "crypt32.lib", "delayimp.lib", "iphlpapi.lib", "mpr.lib", "netapi32.lib", "ntdll.lib", "ole32.lib", "runtimeobject.lib", "secur32.lib", "ws2_32.lib"],
      "include_dirs": ["<!(node -p \"require('node-addon-api').include_dir\")"],
      # Why swallow: an async completion that lands while a worker thread's env tears down cannot
      # throw, and node-addon-api would otherwise napi_fatal_error the whole process (#56967).
      "defines": [
        "NAPI_VERSION=8",
        "NAPI_DISABLE_CPP_EXCEPTIONS",
        "NODE_API_SWALLOW_UNTHROWABLE_EXCEPTIONS",
        "UNICODE",
        "_UNICODE"
      ],
      "msvs_settings": {
        "VCCLCompilerTool": { "ExceptionHandling": 0 },
        # Only the password prompt needs these, and topod loads this addon on servers that may lack it.
        "VCLinkerTool": { "DelayLoadDLLs": ["credui.dll", "netapi32.dll"] }
      },
      "conditions": [
        ["OS!='win'", { "sources": [] , "type": "none" }]
      ]
    }
  ]
}
