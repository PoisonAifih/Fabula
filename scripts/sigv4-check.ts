import assert from 'node:assert/strict'
import { sha256Hex, signAwsRequest } from '../src/sync/s3/sigv4'

// Empty payload hash (AWS published constant)
{
  const empty = await sha256Hex('')
  assert.equal(empty, 'e3b0c44298fc1c149afbf4c8996fb92427ae41e4649b934ca495991b7852b855')
}

// Stable signature for fixed clock (AWS SigV4 shape)
{
  const headers = await signAwsRequest({
    method: 'GET',
    url: 'https://examplebucket.s3.amazonaws.com/test.txt',
    region: 'us-east-1',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    now: new Date('2013-05-24T00:00:00Z'),
  })
  assert.ok(headers.Authorization?.startsWith('AWS4-HMAC-SHA256 Credential=AKIDEXAMPLE/'))
  assert.match(headers.Authorization!, /SignedHeaders=host;x-amz-content-sha256;x-amz-date/)
  assert.match(headers.Authorization!, /Signature=[0-9a-f]{64}/)
  assert.equal(headers['x-amz-date'], '20130524T000000Z')
  // Re-run for stability
  const again = await signAwsRequest({
    method: 'GET',
    url: 'https://examplebucket.s3.amazonaws.com/test.txt',
    region: 'us-east-1',
    accessKeyId: 'AKIDEXAMPLE',
    secretAccessKey: 'wJalrXUtnFEMI/K7MDENG+bPxRfiCYEXAMPLEKEY',
    now: new Date('2013-05-24T00:00:00Z'),
  })
  assert.equal(headers.Authorization, again.Authorization)
}

console.log('sigv4-check: ok')
