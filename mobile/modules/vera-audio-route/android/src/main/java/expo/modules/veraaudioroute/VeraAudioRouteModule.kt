package expo.modules.veraaudioroute

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VeraAudioRouteModule : Module() {
  // Outputs only the wearer can hear. Car, HDMI and the built-in speaker play out loud.
  private val privateTypes = setOf(
    AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
    AudioDeviceInfo.TYPE_WIRED_HEADSET,
    AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
    AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
    AudioDeviceInfo.TYPE_USB_HEADSET,
    AudioDeviceInfo.TYPE_BLE_HEADSET,
  )

  override fun definition() = ModuleDefinition {
    Name("VeraAudioRoute")

    Function("isPrivateOutputConnected") {
      val am = appContext.reactContext?.getSystemService(Context.AUDIO_SERVICE) as? AudioManager
        ?: return@Function false
      am.getDevices(AudioManager.GET_DEVICES_OUTPUTS).any { it.type in privateTypes }
    }
  }
}
