<?php
$source = file_get_contents(__DIR__ . '/../php/index.php');
eval(substr(explode('$config = config();', $source)[0], 5));
$sources = [];
foreach (['claude', 'deepseek', 'cursor', 'grok2api'] as $name) {
    $sources[$name] = ['accounts' => [['name' => $name, 'summary' => 'test']]];
}
$sources['codex']['accounts'] = array_map(static function ($name) {
    return ['name' => $name, 'summary' => 'test'];
}, ['Codex S', 'Codex C', 'Codex old']);
$sources['antigravity']['accounts'] = [
    ['name' => 'AG Gemini', 'summary' => 'test', 'five_hour' => ['used' => 29], 'seven_day' => ['used' => 30]],
    ['name' => 'AG 3P', 'summary' => 'test', 'five_hour' => ['used' => 0], 'seven_day' => ['used' => 50]],
];
$state = ['quota' => ['sources' => $sources]];
assert(array_column(quota_accounts($state), 'name') === ['claude','deepseek','Codex S','Codex C','AG Gemini','AG 3P','grok2api']);
$rows = codex_antigravity_quota_rows($state);
assert(array_column($rows, 'source') === ['codex', 'codex', 'antigravity']);
assert(count($rows[2]['accounts']) === 2);
assert(quota_remaining_metric($rows[2]['accounts'][0]['five_hour'])['used'] === 71);
assert(quota_remaining_metric($rows[2]['accounts'][1]['five_hour'])['used'] === 100);
assert(quota_remaining_metric(null) === null);
echo "Antigravity dashboard quota tests passed\n";

$codex = [
    'name' => 'Codex 1', 'summary' => '5h left 20% · week left 65%',
    'five_hour' => ['used' => 80, 'reset_at' => time() + 3600],
    'seven_day' => ['used' => 35],
];
$state['quota']['sources']['codex']['accounts'] = [$codex];
$account = codex_antigravity_quota_rows($state)[0];
assert($account['summary'] === '5h left 80% · week left 35%');
assert($account['five_hour'] === ['remaining' => 80, 'reset_at' => $codex['five_hour']['reset_at']]);
assert(account_metric($account, 'seven_day')['remaining'] === 35);
assert(strpos(iphone_metric_html('5H', account_metric($account, 'five_hour'), 18300), '<strong>80%</strong>') !== false);
assert(widget_quota_metric(account_metric($account, 'seven_day'), 605100, 'remaining') === ['remaining' => 35, 'reset' => '--']);
assert(widget_quota_metric(null, 18300, 'remaining') === ['remaining' => null, 'reset' => '--']);
assert(widget_quota_metric(['used' => 29], 18300) === ['used' => 29, 'reset' => '--']);

$codex['five_hour'] = ['remaining' => 100];
$codex['seven_day'] = ['remaining' => 0, 'used' => 35];
$fields = codex_quota_fields($codex);
assert($fields['summary'] === '5h left 100% · week left 0%');
assert($fields['seven_day'] === ['remaining' => 0]);
assert(codex_quota_fields($fields) === $fields);
$fields = codex_quota_fields(['five_hour' => ['remaining' => null, 'used' => 60], 'seven_day' => ['remaining' => 12]]);
assert($fields['summary'] === 'week left 12%' && $fields['five_hour'] === null);
assert(codex_quota_fields([])['summary'] === '额度暂未刷新');
echo "Codex remaining quota tests passed\n";
