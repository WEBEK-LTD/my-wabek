# App Store: prepare the version of mobile/app.json for review and send it.
#   ACTION=texts   print the live texts (to compare before they are replaced)
#   ACTION=check   the version, its build, review details and pictures; changes nothing
#   ACTION=notes   write mobile/store/listing/app-review-notes.txt into the review details, keep the rest
#   ACTION=submit  choose the newest build of this version and send it to Apple's review
require 'spaceship'
require 'json'
key = JSON.parse(File.read(ENV.fetch('ASC_JSON')))
Spaceship::ConnectAPI.token = Spaceship::ConnectAPI::Token.from(hash: key.transform_keys(&:to_sym))
RC = Spaceship::ConnectAPI.client.tunes_request_client
ACTION = ENV.fetch('ACTION')
WANT = JSON.parse(File.read('mobile/app.json')).dig('expo', 'version')
app = Spaceship::ConnectAPI::App.find('com.webek.wabek') or abort('App not found')
get = ->(path, params = {}) { RC.get(path, params).body }

if ACTION == 'texts'
  live = get.call("v1/apps/#{app.id}/appStoreVersions", { limit: 10 })['data'].find { |x| x.dig('attributes', 'appStoreState') == 'READY_FOR_SALE' }
  get.call("v1/appStoreVersions/#{live['id']}/appStoreVersionLocalizations")['data'].each { |l| puts "LIVE #{JSON.generate(l['attributes'])}" }
  info = app.fetch_live_app_info
  get.call("v1/appInfos/#{info.id}/appInfoLocalizations")['data'].each { |l| puts "INFO #{JSON.generate(l['attributes'])}" }
  exit
end

v = app.get_edit_app_store_version(platform: 'IOS') or abort('No version is being prepared')
puts "Version #{v.version_string} #{v.app_store_state} release=#{v.release_type}"
abort("Expected #{WANT}") unless v.version_string == WANT
rd = get.call("v1/appStoreVersions/#{v.id}/appStoreReviewDetail")['data'] or abort('No review details')
a = rd['attributes']
puts "Review: contact=#{%w[contactFirstName contactLastName contactPhone contactEmail].all? { |k| !a[k].to_s.empty? }} demo_required=#{a['demoAccountRequired']} demo_user=#{!a['demoAccountName'].to_s.empty?} demo_password=#{!a['demoAccountPassword'].to_s.empty?} notes=#{a['notes'].to_s.size}"
files = get.call("v1/appStoreReviewDetails/#{rd['id']}/appStoreReviewAttachments")['data'] || []
puts "Attachments: #{files.map { |f| "#{f.dig('attributes', 'fileName')} #{f.dig('attributes', 'assetDeliveryState', 'state')}" }}"
v.get_app_store_version_localizations.each do |l|
  puts "  #{l.locale}: desc=#{l.description.to_s.size} new=#{l.whats_new.to_s.size} #{l.get_app_screenshot_sets.map { |s| "#{s.screenshot_display_type}:#{(s.app_screenshots || []).map { |x| x.complete? ? 'ok' : 'NOT READY' }.tally}" }.join(' ')}"
end
if %w[notes submit].include?(ACTION)
  notes = File.read('mobile/store/listing/app-review-notes.txt').strip
  # The recording is only mentioned when it is really there.
  notes = notes.sub(/\A1\. SCREEN RECORDING\n.*?\n\n/m, '').gsub(/^(\d)\. /) { "#{$1.to_i - 1}. " } if files.empty?
  RC.patch("v1/appStoreReviewDetails/#{rd['id']}", { data: { type: 'appStoreReviewDetails', id: rd['id'], attributes: { notes: notes } } })
  puts "Notes written: #{notes.size} characters"
end
builds = Spaceship::ConnectAPI::Build.all(app_id: app.id, version: WANT, sort: '-uploadedDate', limit: 5)
builds.each { |b| puts "Build #{b.version} #{b.app_version} #{b.processing_state} encryption=#{b.uses_non_exempt_encryption.inspect}" }
exit unless ACTION == 'submit'
abort('The demo account is missing in the review details') if a['demoAccountName'].to_s.empty? || a['demoAccountPassword'].to_s.empty?
build = builds.find { |b| b.processing_state == 'VALID' } or abort("No processed build of #{WANT} yet")
v.select_build(build_id: build.id)
puts "Build #{build.version} chosen"
begin
  sub = app.get_ready_review_submission(platform: 'IOS', includes: 'items') || app.create_review_submission(platform: 'IOS')
  sub.add_app_store_version_to_review_items(app_store_version_id: v.id) if (sub.items || []).empty?
  r = sub.submit_for_review
  puts "SENT to Apple: #{r.respond_to?(:state) ? r.state : 'ok'} #{WANT} (#{build.version})"
rescue => e
  abort("Apple refused: #{e.message[0, 3000]}")
end
