Pod::Spec.new do |s|
  s.name           = 'TextReader'
  s.version        = '0.1.0'
  s.summary        = 'Reads printed text in a photo on the device (Apple Vision).'
  s.description    = 'Reads printed text in a photo on the device with Apple Vision, for the IMEI on a phone box.'
  s.license        = 'UNLICENSED'
  s.author         = 'Bolusi'
  s.homepage       = 'https://bolusi.id'
  s.platforms      = { :ios => '15.1' }
  s.swift_version  = '5.9'
  s.source         = { git: '' }
  s.static_framework = true

  s.dependency 'ExpoModulesCore'

  s.pod_target_xcconfig = {
    'DEFINES_MODULE' => 'YES',
  }

  s.source_files = "**/*.{h,m,swift}"
end
