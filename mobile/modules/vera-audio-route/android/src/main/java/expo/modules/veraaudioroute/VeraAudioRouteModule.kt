package expo.modules.veraaudioroute

import android.content.Context
import android.media.AudioDeviceInfo
import android.media.AudioManager
import expo.modules.kotlin.modules.Module
import expo.modules.kotlin.modules.ModuleDefinition

class VeraAudioRouteModule : Module() {
  override fun definition() = ModuleDefinition {
    Name("VeraAudioRoute")

    Function("getOutputRoute") {
      val context = appContext.reactContext
      if (context == null) {
        mapOf("isPrivate" to false, "ports" to emptyList<String>())
      } else {
        val audioManager = context.getSystemService(Context.AUDIO_SERVICE) as AudioManager
        val devices = audioManager.getDevices(AudioManager.GET_DEVICES_OUTPUTS)
        // TYPE_BLE_HEADSET (26) exists from Android 12; the constant is inlined at compile time.
        val privateTypes = setOf(
          AudioDeviceInfo.TYPE_WIRED_HEADSET,
          AudioDeviceInfo.TYPE_WIRED_HEADPHONES,
          AudioDeviceInfo.TYPE_BLUETOOTH_A2DP,
          AudioDeviceInfo.TYPE_BLUETOOTH_SCO,
          AudioDeviceInfo.TYPE_USB_HEADSET,
          26
        )
        val hasPrivate = devices.any { privateTypes.contains(it.type) }
        mapOf(
          // Android lists every connected output; when a private one is connected the system routes
          // media to it instead of the built-in speaker.
          "isPrivate" to hasPrivate,
          "ports" to devices.map { it.type.toString() }
        )
      }
    }
  }
}
