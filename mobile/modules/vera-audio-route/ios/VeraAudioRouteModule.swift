import AVFoundation
import ExpoModulesCore

public class VeraAudioRouteModule: Module {
  // Outputs that only the wearer can hear. Car audio, AirPlay and HDMI are
  // deliberately excluded: they play out loud.
  private static let privateOutputs: Set<AVAudioSession.Port> = [
    .headphones, .bluetoothA2DP, .bluetoothHFP, .bluetoothLE,
  ]
  // While the mic stream holds the session in .record, currentRoute has no
  // outputs, so a headset microphone is the next best sign of earbuds.
  private static let headsetInputs: Set<AVAudioSession.Port> = [.headsetMic, .bluetoothHFP]

  public func definition() -> ModuleDefinition {
    Name("VeraAudioRoute")

    Function("isPrivateOutputConnected") { () -> Bool in
      let session = AVAudioSession.sharedInstance()
      let outputs = session.currentRoute.outputs
      if !outputs.isEmpty {
        return outputs.allSatisfy { Self.privateOutputs.contains($0.portType) }
      }
      return (session.availableInputs ?? []).contains { Self.headsetInputs.contains($0.portType) }
    }
  }
}
