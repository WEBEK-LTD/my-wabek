# Read-only App Store Connect check: why "Add for Review" fails. Changes nothing.
require 'spaceship'
require 'json'
key = JSON.parse(File.read(ENV.fetch('ASC_JSON')))
Spaceship::ConnectAPI.token = Spaceship::ConnectAPI::Token.from(hash: key.transform_keys(&:to_sym))
app = Spaceship::ConnectAPI::App.find('com.webek.wabek') or abort('App not found')
puts "App: #{app.name} (#{app.id}) primary locale=#{app.primary_locale}"
v = app.get_edit_app_store_version(platform: 'IOS')
puts "Version: #{v&.version_string} state=#{v&.app_store_state} release=#{v&.release_type}"
if v
  b = (v.build rescue nil) || (Spaceship::ConnectAPI.get("appStoreVersions/#{v.id}/build").to_models.first rescue nil)
  puts "Selected build: #{b ? "#{b.version} state=#{b.processing_state} expired=#{b.expired} encryption=#{b.uses_non_exempt_encryption.inspect}" : 'NONE'}"
  rd = (v.fetch_app_store_review_detail rescue nil)
  puts "Review detail: #{rd ? {contact: [rd.contact_first_name, rd.contact_last_name].compact.join(' ').empty? ? 'MISSING' : 'ok', phone: rd.contact_phone.to_s.empty? ? 'MISSING' : 'ok', email: rd.contact_email.to_s.empty? ? 'MISSING' : 'ok', demo_required: rd.demo_account_required, demo_user: rd.demo_account_name.to_s.empty? ? 'empty' : 'set'} : 'NONE'}"
  v.get_app_store_version_localizations.each do |l|
    shots = (l.get_app_screenshot_sets.map { |s| "#{s.screenshot_display_type}:#{(s.app_screenshots || []).size}" } rescue ['?'])
    puts "  #{l.locale}: desc=#{l.description.to_s.size} kw=#{l.keywords.to_s.size} support=#{l.support_url.to_s.empty? ? 'MISSING' : 'ok'} shots=#{shots.join(',')}"
  end
end
builds = Spaceship::ConnectAPI::Build.all(app_id: app.id, sort: '-uploadedDate', limit: 5) rescue []
builds.each { |b| puts "Build #{b.version} (#{b.app_version}) state=#{b.processing_state} encryption=#{b.uses_non_exempt_encryption.inspect}" }
info = app.fetch_edit_app_info || app.fetch_live_app_info
puts "AppInfo state=#{info&.app_store_state} age=#{info&.app_store_age_rating} category=#{(info.primary_category&.id rescue '?')}"
(info.get_app_info_localizations rescue []).each { |l| puts "  info #{l.locale}: name=#{l.name} privacyUrl=#{l.privacy_policy_url.to_s.empty? ? 'MISSING' : 'ok'}" }
rc = Spaceship::ConnectAPI.client.tunes_request_client
g = lambda do |path, params = {}|
  r = rc.get(path, params); r.body
rescue => e
  { 'error' => e.message[0, 300] }
end
show = ->(label, body) { puts "#{label}: #{body['error'] ? "ERROR #{body['error']}" : JSON.generate(body['data']).slice(0, 600)}" }
show.call('priceSchedule', g.call("v1/apps/#{app.id}/appPriceSchedule"))
show.call('manualPrices', g.call("v1/appPriceSchedules/#{app.id}/manualPrices", { include: 'appPricePoint' }))
show.call('availabilityV2', g.call("v1/apps/#{app.id}/appAvailabilityV2"))
show.call('privacyPublishState', g.call("v1/apps/#{app.id}/dataUsagePublishState"))
show.call('ageRating', g.call("v1/appInfos/#{info.id}/ageRatingDeclaration"))
show.call('contentRights', { 'data' => g.call("v1/apps/#{app.id}")['data']&.dig('attributes', 'contentRightsDeclaration') })
subs = g.call('v1/reviewSubmissions', { 'filter[app]' => app.id, include: 'items' })
show.call('reviewSubmissions', subs)
(subs['data'] || []).each { |x| show.call("  items of #{x['id']}", g.call("v1/reviewSubmissions/#{x['id']}/items")) }
eu = %w[AUT BEL BGR HRV CYP CZE DNK EST FIN FRA DEU GRC HUN IRL ITA LVA LTU LUX MLT NLD POL PRT ROU SVK SVN ESP SWE]
ta = g.call("v2/appAvailabilities/#{app.id}/territoryAvailabilities", { limit: 200, include: 'territory' })
on = (ta['data'] || []).select { |t| t.dig('attributes', 'available') }.map { |t| t.dig('relationships', 'territory', 'data', 'id') }
puts "available territories: #{on.size}; China on: #{on.include?('CHN')}; EU still on: #{(on & eu).inspect}#{ta['error'] ? ' ERR ' + ta['error'] : ''}"


vs = g.call("v1/apps/#{app.id}/appStoreVersions", { limit: 6, 'fields[appStoreVersions]' => 'versionString,appStoreState,appVersionState,releaseType,createdDate' })
(vs['data'] || []).each { |x| puts "version #{JSON.generate(x['attributes'])}" }
(Spaceship::ConnectAPI::Build.all(app_id: app.id, sort: '-uploadedDate', limit: 8) rescue []).each { |b| puts "build #{b.version} #{b.app_version} #{b.processing_state} #{b.uploaded_date} expired=#{b.expired}" }
grp = g.call("v1/apps/#{app.id}/subscriptionGroups", { include: 'subscriptions' })
(grp['included'] || []).each { |x| puts "subscription #{x.dig('attributes', 'productId')} #{x.dig('attributes', 'state')}" }
