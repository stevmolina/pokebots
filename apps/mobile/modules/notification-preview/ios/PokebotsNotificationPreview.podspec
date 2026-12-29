Pod::Spec.new do |s|
  s.name = 'PokebotsNotificationPreview'
  s.version = '1.0.0'
  s.summary = 'Share notification preview keys with the iOS notification service'
  s.license = 'PolyForm-Noncommercial-1.0.0'
  s.author = 'Pokebots'
  s.homepage = 'https://github.com/stevmolina/pokebots'
  s.platforms = { :ios => '16.4' }
  s.swift_version = '5.9'
  s.source = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
