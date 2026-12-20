import ExpoModulesCore

public class TopoCrashCaptureModule: Module {
  public func definition() -> ModuleDefinition {
    Name("TopoCrashCapture")

    Function("pendingNativeCrashes") { () -> String in
      NativeCrashLog.pending()
    }

    Function("acknowledgeNativeCrashes") { (ack: String) in
      NativeCrashLog.acknowledge(ack)
    }

    // Off the JS call, so it ends the process as a native crash and not as a JS error.
    Function("crashForTest") {
      DispatchQueue.main.async {
        fatalError("Topo crash test: native")
      }
    }
  }
}
