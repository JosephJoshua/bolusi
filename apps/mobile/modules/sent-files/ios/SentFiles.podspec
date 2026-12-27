Pod::Spec.new do |s|
  s.name           = 'SentFiles'
  s.version        = '0.1.0'
  s.summary        = 'Opens and saves a file sent in the chat.'
  s.description    = 'Shows a file sent in the chat in Quick Look, or keeps it in Photos or Files.'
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
