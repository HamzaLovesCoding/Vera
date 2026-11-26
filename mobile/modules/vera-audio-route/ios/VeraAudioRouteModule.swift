import AVFoundation
import ExpoModulesCore

public class VeraAudioRouteModule: Module {
  public func definition() -> ModuleDefinition {
    Name("VeraAudioRoute")

    // Synchronous: reading the current route is cheap.
    Function("getOutputRoute") { () -> [String: Any] in
      let outputs = AVAudioSession.sharedInstance().currentRoute.outputs
      let privatePorts: Set<AVAudioSession.Port> = [
        .headphones,
        .bluetoothA2DP,
        .bluetoothHFP,
        .bluetoothLE,
        .usbAudio,
      ]
      let isPrivate = !outputs.isEmpty && outputs.allSatisfy { privatePorts.contains($0.portType) }
      return [
        "isPrivate": isPrivate,
        "ports": outputs.map { $0.portType.rawValue },
      ]
    }
  }
}
