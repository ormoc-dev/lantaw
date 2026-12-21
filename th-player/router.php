<?php
/**
 * Local (XAMPP) entry for the cleaned Thailand player.
 * Hands the request to api/th-player-cli.mjs, which strips the embed's ad scripts.
 */
declare(strict_types=1);

function fail(int $status): void
{
    http_response_code($status);
    header('Content-Type: text/plain; charset=utf-8');
    echo 'Player unavailable';
    exit;
}

$uriPath = parse_url($_SERVER['REQUEST_URI'] ?? '', PHP_URL_PATH) ?: '';
$kind = 'page';
$file = '';
$type = '';
$id = '';
$season = '';
$episode = '';

if (($_GET['kind'] ?? '') === 'asset') {
    $kind = 'asset';
    $file = (string) ($_GET['file'] ?? '');
} elseif (preg_match('#/embed/(movie|tv)/([A-Za-z0-9]+)(?:/(\d+)/(\d+))?/?$#', $uriPath, $match)) {
    $type = $match[1];
    $id = $match[2];
    $season = $match[3] ?? '';
    $episode = $match[4] ?? '';
} else {
    fail(404);
}

$https = !empty($_SERVER['HTTPS']) && $_SERVER['HTTPS'] !== 'off';
$scheme = $https ? 'https' : 'http';
$host = $_SERVER['HTTP_HOST'] ?? 'localhost';
$script = str_replace('\\', '/', (string) ($_SERVER['SCRIPT_NAME'] ?? '/th-player/router.php'));
$publicBase = $scheme . '://' . $host . rtrim(dirname($script), '/');

$query = $_GET;
unset($query['kind'], $query['file']);

$payload = json_encode([
    'kind' => $kind,
    'type' => $type,
    'id' => $id,
    'season' => $season,
    'episode' => $episode,
    'file' => $file,
    'query' => $query,
    'publicBase' => $publicBase,
], JSON_UNESCAPED_SLASHES);

$cli = dirname(__DIR__) . DIRECTORY_SEPARATOR . 'api' . DIRECTORY_SEPARATOR . 'th-player-cli.mjs';
$command = 'node ' . escapeshellarg($cli);
$descriptors = [
    0 => ['pipe', 'r'],
    1 => ['pipe', 'w'],
    2 => ['pipe', 'w'],
];
$process = proc_open($command, $descriptors, $pipes, dirname(__DIR__));
if (!is_resource($process)) {
    fail(500);
}

fwrite($pipes[0], $payload);
fclose($pipes[0]);
$stdout = stream_get_contents($pipes[1]);
fclose($pipes[1]);
fclose($pipes[2]);
proc_close($process);

$result = json_decode($stdout ?: '', true);
if (!is_array($result) || !isset($result['body'])) {
    fail(502);
}

http_response_code((int) ($result['status'] ?? 200));
foreach (($result['headers'] ?? []) as $name => $value) {
    header($name . ': ' . $value);
}
echo $result['body'];
