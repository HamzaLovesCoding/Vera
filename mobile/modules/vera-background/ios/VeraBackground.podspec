Pod::Spec.new do |s|
  s.name           = 'VeraBackground'
  s.version        = '1.0.0'
  s.summary        = 'More background time after a badge press.'
  s.author         = 'Vera'
  s.homepage       = 'https://example.com/vera'
  s.license        = 'MIT'
  s.platforms      = { :ios => '16.4' }
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.{h,m,swift}'
end
