"""Model-bound, editable capacity and price estimates. No cloud login required."""
from datetime import date
import math
from core.model_profile import inspect_model

CATALOG = {
    'aws': {'region': 'us-east-1', 'service': 'SageMaker real-time endpoint',
        'source': 'https://aws.amazon.com/sagemaker/ai/pricing/',
        'machines': [('ml.m5.xlarge', 4, 16, 0, .23), ('ml.m5.2xlarge', 8, 32, 0, .46),
                     ('ml.m5.4xlarge', 16, 64, 0, .922), ('ml.g4dn.xlarge', 4, 16, 16, .7364)]},
    'azure': {'region': 'eastus', 'service': 'Azure ML managed online endpoint',
        'source': 'https://prices.azure.com/api/retail/prices',
        'machines': [('Standard_DS3_v2', 4, 14, 0, .293), ('Standard_DS4_v2', 8, 28, 0, .586),
                     ('Standard_DS5_v2', 16, 56, 0, 1.172)]},
    'gcp': {'region': 'us-central1', 'service': 'Vertex AI online endpoint',
        'source': 'https://cloud.google.com/vertex-ai/pricing',
        'machines': [('n1-standard-4', 4, 15, 0, .21849885), ('n1-standard-8', 8, 30, 0, .4369977),
                     ('n1-standard-16', 16, 60, 0, .8739954), ('n1-standard-4+t4', 4, 15, 16, .56849885)]},
    'private': {'region': 'self-hosted', 'service': 'Docker on your own infrastructure',
        'source': 'user-supplied electricity and hardware costs',
        'machines': [('existing-hardware', 0, 0, 0, 0)]},
}
CATALOG_DATE = '2026-11-17'


# Reference assumptions in USD. Update together with the catalog date.
# Source archive and image each persist once per deployment, not per replica.
STORAGE = {
    # source $/GiB, image $/GiB, included image GiB, monthly registry charge
    'aws': (.023, .10, 0, 0),
    'azure': (0, .10, 10, 5),  # Basic registry, no separate source bucket
    'gcp': (.020, .10, 0, 0),
}


def amount(edit, key, default, minimum=0, maximum=1_000_000):
    try:
        value = float(edit.get(key, default))
    except (TypeError, ValueError):
        raise ValueError(f'Enter a number for {key.replace("_", " ")}') from None
    if not math.isfinite(value) or not minimum <= value <= maximum:
        raise ValueError(f'{key.replace("_", " ")} must be between {minimum} and {maximum}')
    return value


def recommendations(source, edits=None, scanned_fingerprint=None):
    edits = edits or {}
    initial = inspect_model(source)
    if scanned_fingerprint and initial['fingerprint'] != scanned_fingerprint:
        raise ValueError('The model artifact changed since the scan. Scan the new artifact before deploying it.')
    offers = []
    for provider, catalog in CATALOG.items():
        edit = edits.get(provider, {})
        model = inspect_model(source, edit.get('context_length', 4096), edit.get('concurrency', 1))
        hours = amount(edit, 'hours_per_month', 730, 1, 744)
        replicas = amount(edit, 'replicas', 1, 1, 1 if provider == 'private' else 10)
        if not replicas.is_integer():
            raise ValueError('Choose a whole number of replicas')
        replicas = int(replicas)
        machines = catalog['machines']
        choices = [{'id': m[0], 'vcpus': m[1], 'ram_gib': m[2], 'vram_gib': m[3], 'hourly_usd': m[4]} for m in machines]
        fits = lambda m: provider == 'private' or (m[2] >= model['required_ram_gib'] and (not m[3] or (model['format'] == 'gguf' and m[3] >= model['recommended_vram_gib'])))
        eligible = [m for m in machines if fits(m)]
        selected = next((m for m in machines if m[0] == edit.get('instance_type')), None)
        if edit.get('instance_type') and selected is None:
            raise ValueError('Choose an instance from the supported catalog')
        chosen = selected or (min(eligible, key=lambda m: m[4]) if eligible else machines[-1])
        region = edit.get('region', catalog['region'])
        if region != catalog['region']:
            raise ValueError('This pricing catalog currently covers the displayed reference regions only. Other regions need a verified regional price catalog.')
        hourly = chosen[4]
        overrides = {}
        if provider == 'private':
            watts = amount(edit, 'power_watts', 200, maximum=10000)
            kwh = amount(edit, 'electricity_usd_kwh', .15, maximum=100)
            hardware = amount(edit, 'hardware_monthly_usd', 0, maximum=100000)
            hourly = watts / 1000 * kwh
            charges = {'Electricity': hourly * hours, 'Hardware': hardware}
            reason = 'One local Docker container. Check available host memory before starting.'
        else:
            archive_rate, image_rate, included, registry = STORAGE[provider]
            # An optional quoted hourly rate belongs only to its chosen machine.
            if edit.get('rate_instance') == chosen[0] and edit.get('rate_usd_hour') not in (None, ''):
                hourly = amount(edit, 'rate_usd_hour', hourly, .000001, 100000)
                overrides.update(rate_instance=chosen[0], rate_usd_hour=hourly)
            extra = amount(edit, 'extras_usd', 0)
            storage = model['size_bytes'] / (1024 ** 3)
            image = amount(edit, 'image_gib', round(storage + (6 if chosen[3] else 2), 3), 0, 100000)
            overrides.update(extras_usd=extra, image_gib=image)
            charges = {'Endpoint compute': hourly * hours * replicas,
                       'Image storage': max(0, image - included) * image_rate,
                       'Source storage': storage * archive_rate,
                       'Registry base': registry, 'Other monthly costs': extra}
            reason = ('Selected instance.' if selected else 'Lowest listed compute rate that fits.' if eligible
                      else 'No listed instance fits this model.')
        charges = {key: round(value, 2) for key, value in charges.items()}
        monthly = round(sum(charges.values()), 2)
        setup = amount(edit, 'setup_usd', 0)
        overrides['setup_usd'] = setup
        config = {'deployment_mode': 'managed_model', 'region': region, 'instance_type': chosen[0],
            'replicas': replicas, 'hours_per_month': hours, 'context_length': model['context_length'],
            'concurrency': model['concurrency'], 'model_source': model['source'],
            'model_fingerprint': model['fingerprint'], 'model_format': model['format'],
            'accelerator': 'gpu' if chosen[3] else 'cpu', 'endpoint_scope': 'authenticated',
            'scan_id': edit.get('scan_id', ''), 'estimated_monthly_usd': round(monthly, 2)}
        config.update(overrides)
        if provider == 'private':
            config.update(power_watts=watts, electricity_usd_kwh=kwh, hardware_monthly_usd=hardware)
        warnings = [
            'Endpoint hours include idle time. This setting does not schedule shutdown.',
            'Storage assumes one retained image and source archive where applicable. Image size is estimated from weights plus runtime.',
            'Add build, network, logging and other service charges below. Taxes, discounts and free tiers vary.']
        if provider == 'azure':
            warnings.append('Basic registry allowance assumes 10 GiB included. Workspace storage and supporting services are extra.')
        if provider == 'private':
            warnings = ['Based on power and hardware assumptions. Internet and maintenance are extra.']
        offers.append({'provider': provider, 'service': catalog['service'], 'config': config,
            'model': model, 'instances': choices, 'fits': fits(chosen),
            'reason': reason,
            'estimate': {'monthly_usd': round(monthly, 2), 'hourly_usd': hourly, 'currency': 'USD',
                'hours_per_month': hours, 'replicas': replicas, 'source': catalog['source'],
                'as_of': CATALOG_DATE, 'breakdown': charges, 'first_month_usd': round(monthly + setup, 2),
                'custom_rate': 'rate_usd_hour' in overrides,
                'basis': 'local_inputs' if provider == 'private' else 'reference_catalog', 'warnings': warnings}})
    return {'model': initial, 'offers': offers, 'generated_on': date.today().isoformat()}
