Pod::Spec.new do |s|
  s.name           = 'PokebotsFreshConnection'
  s.version        = '1.0.0'
  s.summary        = 'A fresh account connection for Pokebots'
  s.description    = 'Opens one account request on its own connection, so a silent pooled connection cannot hold it.'
  s.license        = 'PolyForm-Noncommercial-1.0.0'
  s.author         = 'Pokebots'
  s.homepage       = 'https://pokebots.xyz'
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
