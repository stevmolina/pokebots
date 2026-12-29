Pod::Spec.new do |s|
  s.name           = 'OpenBotBackgroundSend'
  s.version        = '1.0.0'
  s.summary        = 'Background send window for Pokebots'
  s.description    = 'Requests short iOS background execution time so outgoing messages and attachments can finish sending after the user leaves the app.'
  s.license        = 'PolyForm-Noncommercial-1.0.0'
  s.author         = 'Pokebots'
  s.homepage       = 'https://openbot.run'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.source_files = "**/*.swift"
  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
    'SWIFT_COMPILATION_MODE' => 'wholemodule'
  }
end
