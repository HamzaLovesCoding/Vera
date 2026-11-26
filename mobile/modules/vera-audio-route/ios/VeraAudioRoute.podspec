Pod::Spec.new do |s|
  s.name           = 'VeraAudioRoute'
  s.version        = '0.1.0'
  s.summary        = 'Reports whether the current audio output is private (earbuds or headphones).'
  s.description    = 'Local Expo module used by the Vera app so spoken results never use the loudspeaker.'
  s.author         = 'Vera team'
  s.homepage       = 'https://docs.expo.dev/modules/'
  s.platforms      = { :ios => '15.1' }
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,mm,swift}"
end
