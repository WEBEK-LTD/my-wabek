Pod::Spec.new do |s|
  s.name           = 'WabekLink'
  s.version        = '1.0.0'
  s.summary        = 'Notification replies and the watch app of WABEK'
  s.author         = 'WABEK'
  s.homepage       = 'https://waabek.com'
  s.license        = 'UNLICENSED'
  s.platforms      = { :ios => '16.4' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true
  s.dependency 'ExpoModulesCore'
  s.dependency 'ExpoNotifications'
  s.source_files = '**/*.swift'
  s.pod_target_xcconfig = { 'DEFINES_MODULE' => 'YES' }
end
